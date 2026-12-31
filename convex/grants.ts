import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import {
  internalMutation,
  internalQuery,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { getAccessSchema } from "./accessSchema";
import { recordAudit, withAuditOrigin } from "./audit";
import { scheduleBackchannelLogout } from "./backchannel";
import { markAccessApproved } from "./clientAccess";
import { isSelfOrDescendant } from "./entities";
import {
  CONFLICT_MESSAGES,
  dimensionTypes,
  findGrantConflict,
  profileAccepts,
  unmetRequires,
  type GrantConflict,
} from "./lib/accessSchemaRules";
import { deleteGrant, insertGrant } from "./lib/accessStore";
import { fail } from "./lib/errors";
import { bumpGrantVersion, readGrantVersion } from "./lib/grantVersion";
import { getPrimaryEmail } from "./lib/userEmails";
import { actor, type Actor } from "./lib/validators";
import { revokeUserClientRefreshTokens } from "./oidc/store";

const readVersion = readGrantVersion;
export { bumpGrantVersion };

export async function listGrants(ctx: QueryCtx, userId: Id<"users">, clientId: Id<"clients">) {
  return await ctx.db
    .query("grants")
    .withIndex("by_user_client", (q) => q.eq("userId", userId).eq("clientId", clientId))
    .collect();
}

const normalize = (xs: string[] | undefined) => [...new Set(xs ?? [])].sort();

import { grantInput, grantPermissions, type PermissionsLike } from "./lib/grantInput";
export { grantInput, grantPermissions };
export type GrantInput = {
  profile: string;
  permissions?: string[];
  dimensions?: Doc<"grants">["dimensions"];
};
/** Grant validado contra o accessSchema, com permissões normalizadas. */
export type NormalizedGrant = {
  profile: string;
  permissions: string[];
  dimensions: Doc<"grants">["dimensions"];
};

/**
 * Valida perfil, permissões e dimensões contra o accessSchema do client.
 * Só lê: pode ser chamada dentro de try/catch sem deixar escrita pela metade.
 */
export async function validateGrantInput(
  ctx: QueryCtx,
  client: Doc<"clients">,
  input: GrantInput,
): Promise<{ grant: NormalizedGrant; schema: Doc<"accessSchemas"> }> {
  const schema = await getAccessSchema(ctx, client._id);
  if (!schema) fail("NO_ACCESS_SCHEMA", "O client ainda não tem accessSchema.");

  const profile = schema.profiles.find((p) => p.key === input.profile);
  if (!profile) fail("UNKNOWN_PROFILE", `Perfil "${input.profile}" não existe.`);

  // Sem permissões no grant, valem as que o perfil traz.
  const permissions = normalize(
    input.permissions ?? profile.defaultPermissions ?? profile.defaultScopes,
  );
  const schemaPermissions = schema.permissions ?? [
    ...(schema.scopes ?? []),
    ...(schema.modifiers ?? []),
  ];
  const permissionKeys = new Set(schemaPermissions.map((p) => p.key));
  for (const k of permissions) {
    if (!permissionKeys.has(k)) fail("UNKNOWN_PERMISSION", `Permissão "${k}" não existe.`);
    if (!profileAccepts(profile, k)) {
      fail("PERMISSION_NOT_IN_PROFILE", `O perfil "${profile.key}" não aceita a permissão "${k}".`);
    }
  }

  const [unmet] = unmetRequires(schemaPermissions, permissions);
  if (unmet !== undefined) {
    fail("PERMISSION_REQUIRES", `"${unmet.key}" só vale junto com "${unmet.requires}".`);
  }

  // Dimensões: as do perfil, uma entidade cada (ou várias, se o perfil marca `multiple`),
  // do tipo e tenant certos e sem repetir a mesma entidade.
  const multiple = new Set(profile.multiple ?? []);
  const byDim = new Map<string, Id<"entities">[]>();
  const seen = new Set<string>();
  for (const d of input.dimensions ?? []) {
    const list = byDim.get(d.dimension) ?? [];
    if (
      !profile.dimensions.includes(d.dimension) ||
      (list.length > 0 && !multiple.has(d.dimension))
    ) {
      fail("UNEXPECTED_DIMENSION", `Dimensão "${d.dimension}" não cabe no perfil.`);
    }
    const k = `${d.dimension}=${d.entityId}`;
    if (seen.has(k)) continue;
    seen.add(k);
    list.push(d.entityId);
    byDim.set(d.dimension, list);
  }
  for (const dk of profile.dimensions) {
    if (!byDim.has(dk)) fail("MISSING_DIMENSION", `Falta a dimensão "${dk}".`);
  }
  for (const [dk, entityIds] of byDim) {
    const def = schema.dimensions.find((x) => x.key === dk);
    for (const entityId of entityIds) {
      const entity = await ctx.db.get("entities", entityId);
      if (
        !def ||
        !entity ||
        entity.tenantId !== client.tenantId ||
        !dimensionTypes(def).includes(entity.type)
      ) {
        fail("INVALID_DIMENSION_VALUE", `Entidade inválida para a dimensão "${dk}".`);
      }
      if (def.within !== undefined) {
        let inside = false;
        for (const root of def.within) {
          if (await isSelfOrDescendant(ctx, entityId, root)) {
            inside = true;
            break;
          }
        }
        if (!inside) {
          fail("OUTSIDE_WITHIN", `A entidade de "${dk}" está fora do que esta dimensão permite.`);
        }
      }
      if (def.dependsOn !== undefined) {
        const parentIds = byDim.get(def.dependsOn) ?? [];
        let matchesAnyParent = false;
        for (const parentEntity of parentIds) {
          if (await isSelfOrDescendant(ctx, entityId, parentEntity)) {
            matchesAnyParent = true;
            break;
          }
        }
        if (!matchesAnyParent) {
          fail(
            "DEPENDENCY_MISMATCH",
            `A entidade de "${dk}" não está dentro da escolhida em "${def.dependsOn}".`,
          );
        }
      }
    }
  }
  const dimensions = [...byDim].flatMap(([dimension, ids]) =>
    ids.map((entityId) => ({ dimension, entityId })),
  );
  return { grant: { profile: input.profile, permissions, dimensions }, schema };
}

/** Conflito do grant com os que o usuário já tem no client (regra em `findGrantConflict`). */
export async function checkGrantConflict(
  ctx: QueryCtx,
  schema: Doc<"accessSchemas">,
  userId: Id<"users">,
  grant: NormalizedGrant,
): Promise<GrantConflict | null> {
  const existing = await listGrants(ctx, userId, schema.clientId);
  return findGrantConflict(schema.profiles, grant, existing);
}

/**
 * Concede um grant: valida, confere conflito, grava, sobe o `gv` e registra no audit log.
 * Caminho único para toda concessão (direta, convite, aprovação, cadastro aberto).
 */
export async function createGrant(
  ctx: MutationCtx,
  args: {
    actor: Actor;
    client: Doc<"clients">;
    userId: Id<"users">;
    input: GrantInput;
    /** Origem, só para o audit log (ex.: "invite", "signup_open"). */
    source?: string;
    auditOrigin?: string;
  },
): Promise<Id<"grants">> {
  const { client, userId } = args;
  if (!(await ctx.db.get("users", userId))) fail("NOT_FOUND", "Usuário não existe.");
  const { grant, schema } = await validateGrantInput(ctx, client, args.input);
  const existing = await listGrants(ctx, userId, client._id);
  const conflict = findGrantConflict(schema.profiles, grant, existing);
  if (conflict) fail(conflict, CONFLICT_MESSAGES[conflict]);

  const grantId = await insertGrant(ctx, {
    tenantId: client.tenantId,
    clientId: client._id,
    userId,
    ...grant,
  });
  const gv = await bumpGrantVersion(ctx, userId, client._id);
  // Quem já tinha acesso pode ter um token com o perfil velho: avisa o app para renová-lo.
  if (existing.length > 0)
    await scheduleBackchannelLogout(ctx, {
      userId,
      clientId: client._id,
      gv,
      reason: "grants_changed",
    });
  await markAccessApproved(ctx, client, userId, args.actor);
  await recordAudit(ctx, {
    actor: args.actor,
    action: "grant.created",
    target: { type: "grant", id: grantId },
    tenantId: client.tenantId,
    clientId: client._id,
    details: withAuditOrigin(
      { userId, ...grant, gv, ...(args.source ? { source: args.source } : {}) },
      args.auditOrigin,
    ),
  });
  return grantId;
}

export const grant = internalMutation({
  args: {
    actor,
    auditOrigin: v.optional(v.string()),
    clientId: v.id("clients"),
    userId: v.id("users"),
    ...grantInput,
  },
  handler: async (ctx, { actor, auditOrigin, clientId, userId, ...input }) => {
    const client = await ctx.db.get("clients", clientId);
    if (!client) fail("NOT_FOUND", "Client não existe.");
    return await createGrant(ctx, { actor, auditOrigin, client, userId, input });
  },
});

export const revoke = internalMutation({
  args: { actor, auditOrigin: v.optional(v.string()), grantId: v.id("grants") },
  handler: async (ctx, { actor, auditOrigin, grantId }) => {
    const g = await ctx.db.get("grants", grantId);
    if (!g) fail("NOT_FOUND", "Grant não existe.");
    await deleteGrant(ctx, grantId);
    await assertProfilesStillHeld(ctx, g.clientId, [g.profile]);
    const gv = await bumpGrantVersion(ctx, g.userId, g.clientId);
    const remaining = await listGrants(ctx, g.userId, g.clientId);
    if (remaining.length === 0) {
      await revokeUserClientRefreshTokens(ctx, {
        userId: g.userId,
        tenantId: g.tenantId,
        clientId: g.clientId,
        reason: "last_grant_revoked",
      });
    }
    // Último grant: corte total. Senão, só a troca de perfil: o app renova o token (refresh segue valendo).
    await scheduleBackchannelLogout(ctx, {
      userId: g.userId,
      clientId: g.clientId,
      gv,
      ...(remaining.length > 0 ? { reason: "grants_changed" as const } : {}),
    });
    await recordAudit(ctx, {
      actor,
      action: "grant.revoked",
      target: { type: "grant", id: grantId },
      tenantId: g.tenantId,
      clientId: g.clientId,
      details: withAuditOrigin(
        {
          userId: g.userId,
          profile: g.profile,
          permissions: grantPermissions(g),
          dimensions: g.dimensions,
          gv,
        },
        auditOrigin,
      ),
    });
    return gv;
  },
});

/**
 * Perfis marcados `atLeastOne` (ex.: root) não podem ficar vazios no app por causa
 * de uma remoção. Roda depois das escritas: se falhar, a mutação inteira volta.
 */
async function assertProfilesStillHeld(
  ctx: MutationCtx,
  clientId: Id<"clients">,
  removedProfiles: string[],
) {
  if (removedProfiles.length === 0) return;
  const schema = await getAccessSchema(ctx, clientId);
  for (const key of new Set(removedProfiles)) {
    if (!schema?.profiles.find((p) => p.key === key)?.atLeastOne) continue;
    const holder = await ctx.db
      .query("grants")
      .withIndex("by_client_user", (q) => q.eq("clientId", clientId))
      .filter((q) => q.eq(q.field("profile"), key))
      .first();
    if (!holder)
      fail("LAST_HOLDER", `O app precisa de pelo menos uma pessoa com o perfil "${key}".`);
  }
}

export const grantKey = (
  g: { profile: string; dimensions: Doc<"grants">["dimensions"] } & PermissionsLike,
) =>
  JSON.stringify([
    g.profile,
    [...g.dimensions].map((d) => `${d.dimension}=${d.entityId}`).sort(),
    [...new Set(grantPermissions(g))].sort(),
  ]);

/**
 * Grava de uma vez todos os grants do usuário no client (painel lateral de usuários).
 * Valida o conjunto final inteiro antes de escrever; o que não mudou fica como está,
 * o `gv` sobe uma vez e a sessão do app só cai se o usuário ficar sem nenhum grant.
 */
export const setForUserClient = internalMutation({
  args: {
    actor,
    auditOrigin: v.optional(v.string()),
    clientId: v.id("clients"),
    userId: v.id("users"),
    grants: v.array(v.object(grantInput)),
  },
  handler: async (ctx, args) => await setUserClientGrants(ctx, args),
});

/** Valida e normaliza um conjunto de grants para o client (sem gravar). */
export async function validateGrantSet(
  ctx: QueryCtx,
  client: Doc<"clients">,
  grants: GrantInput[],
): Promise<NormalizedGrant[]> {
  const wanted: NormalizedGrant[] = [];
  for (const input of grants) {
    const { grant, schema } = await validateGrantInput(ctx, client, input);
    const conflict = findGrantConflict(schema.profiles, grant, wanted);
    if (conflict) fail(conflict, CONFLICT_MESSAGES[conflict]);
    wanted.push(grant);
  }
  return wanted;
}

export async function setUserClientGrants(
  ctx: MutationCtx,
  {
    actor,
    auditOrigin,
    clientId,
    userId,
    grants,
    batchId,
  }: {
    actor: Actor;
    auditOrigin?: string;
    clientId: Id<"clients">;
    userId: Id<"users">;
    grants: GrantInput[];
    /** Gravação feita por um lote (tela de acesso em lote ou MCP): marca a auditoria. */
    batchId?: string;
  },
): Promise<number> {
  {
    const client = await ctx.db.get("clients", clientId);
    if (!client) fail("NOT_FOUND", "Client não existe.");
    if (!(await ctx.db.get("users", userId))) fail("NOT_FOUND", "Usuário não existe.");

    const wanted = await validateGrantSet(ctx, client, grants);

    const existing = await listGrants(ctx, userId, clientId);
    const pending = new Map<string, NormalizedGrant>();
    for (const g of wanted) pending.set(grantKey(g), g);
    const toDelete = existing.filter((g) => !pending.delete(grantKey(g)));
    const toAdd = [...pending.values()];
    if (toDelete.length === 0 && toAdd.length === 0) {
      return (await readVersion(ctx, userId, clientId))?.gv ?? 0;
    }

    for (const g of toDelete) await deleteGrant(ctx, g._id);
    const added: Id<"grants">[] = [];
    for (const g of toAdd) {
      added.push(await insertGrant(ctx, { tenantId: client.tenantId, clientId, userId, ...g }));
    }
    await assertProfilesStillHeld(
      ctx,
      clientId,
      toDelete.map((g) => g.profile),
    );
    const gv = await bumpGrantVersion(ctx, userId, clientId);
    if (wanted.length > 0) {
      await markAccessApproved(ctx, client, userId, actor);
    } else {
      await revokeUserClientRefreshTokens(ctx, {
        userId,
        tenantId: client.tenantId,
        clientId,
        reason: "last_grant_revoked",
      });
    }
    // Um único aviso por chamada: corte total (lista vazia) ou só troca de grants. Quem não
    // tinha acesso antes não tem token para renovar.
    if (existing.length > 0) {
      await scheduleBackchannelLogout(ctx, {
        userId,
        clientId,
        gv,
        ...(wanted.length > 0 ? { reason: "grants_changed" as const } : {}),
      });
    }
    const source = batchId ? { source: "bulk" as const, batchId } : { source: "set" as const };
    for (const g of toDelete) {
      const { profile, dimensions } = g;
      await recordAudit(ctx, {
        actor,
        action: "grant.revoked",
        target: { type: "grant", id: g._id },
        tenantId: client.tenantId,
        clientId,
        details: withAuditOrigin(
          { userId, profile, permissions: grantPermissions(g), dimensions, gv, ...source },
          auditOrigin,
        ),
      });
    }
    for (const [i, g] of toAdd.entries()) {
      await recordAudit(ctx, {
        actor,
        action: "grant.created",
        target: { type: "grant", id: added[i]! },
        tenantId: client.tenantId,
        clientId,
        details: withAuditOrigin({ userId, ...g, gv, ...source }, auditOrigin),
      });
    }
    return gv;
  }
}

export const listForUserClient = internalQuery({
  args: { userId: v.id("users"), clientId: v.id("clients") },
  handler: async (ctx, { userId, clientId }) => await listGrants(ctx, userId, clientId),
});

export const getVersion = internalQuery({
  args: { userId: v.id("users"), clientId: v.id("clients") },
  handler: async (ctx, { userId, clientId }) => (await readVersion(ctx, userId, clientId))?.gv ?? 0,
});

/** Para mudanças fora dos grants que também devem renovar o token (bloqueio, perfil). */
export const bumpVersion = internalMutation({
  args: { userId: v.id("users"), clientId: v.id("clients") },
  handler: async (ctx, { userId, clientId }) => await bumpGrantVersion(ctx, userId, clientId),
});

const MAX_PAGE = 100;

/**
 * Usuários com ao menos um grant no client, um por linha com os grants dele.
 * Paginação própria por `userId` (o cursor é o último userId da página), porque a
 * tabela tem um grant por linha e a página precisa de usuários distintos.
 */
export const listUsersByClient = internalQuery({
  args: { clientId: v.id("clients"), paginationOpts: paginationOptsValidator },
  handler: async (ctx, { clientId, paginationOpts }) => {
    let after: Id<"users"> | null = null;
    if (paginationOpts.cursor) {
      after = ctx.db.normalizeId("users", paginationOpts.cursor);
      if (!after) fail("INVALID_CURSOR", "Cursor inválido.");
    }
    const nextUser = async (from: Id<"users"> | null) => {
      const g = await ctx.db
        .query("grants")
        .withIndex("by_client_user", (q) =>
          from ? q.eq("clientId", clientId).gt("userId", from) : q.eq("clientId", clientId),
        )
        .first();
      return g?.userId ?? null;
    };
    const size = Math.max(1, Math.min(paginationOpts.numItems, MAX_PAGE));
    const page = [];
    let isDone = false;
    while (page.length < size) {
      const userId = await nextUser(after);
      if (!userId) {
        isDone = true;
        break;
      }
      page.push({
        userId,
        email: await getPrimaryEmail(ctx, userId),
        grants: await listGrants(ctx, userId, clientId),
      });
      after = userId;
    }
    if (!isDone) isDone = (await nextUser(after)) === null;
    return { page, isDone, continueCursor: after ?? "" };
  },
});
