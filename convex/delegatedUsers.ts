import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import {
  internalMutation,
  internalQuery,
  type ActionCtx,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { getAccessSchema } from "./accessSchema";
import { requireVerifiedUser, userActor } from "./admin/auth";
import {
  grantCoveredByManager,
  listManagedClientsByUser,
  mergeScopedGrants,
  resolveClientManagerScope,
  type ClientManagerScope,
} from "./delegatedScope";
import { isSelfOrDescendant } from "./entities";
import { setUserClientGrants, validateGrantSet, type GrantInput } from "./grants";
import { normalizeEmail } from "./lib/emails";
import { fail } from "./lib/errors";
import { dimensionTypes } from "./lib/accessSchemaRules";
import { grantInput, grantPermissions } from "./lib/grantInput";
import { findUserIdByEmail, getPrimaryEmail } from "./lib/userEmails";
import { isSuspendedIn } from "./suspension";
import { pendingAccessOf, pendingTenantInvites } from "./tenantInvites";
import { assertUserInTenant, belongsToTenant } from "./tenantUsers";
import { getEffectivePrefs } from "./userPrefs";

const MAX_ROWS = 5000;

export type ScopedUserGrant = {
  _id: Id<"grants">;
  profile: string;
  permissions: string[];
  dimensions: { dimension: string; entityId: Id<"entities"> }[];
};

export type ScopedUserRow = {
  userId: Id<"users">;
  email: string | null;
  name: string | null;
  grants: ScopedUserGrant[];
  suspended: boolean;
};

export type ScopedInviteRow = {
  inviteId: Id<"tenantInvites">;
  email: string;
  name: string | null;
  expiresAt: number;
  grants: {
    profile: string;
    permissions: string[];
    dimensions: { dimension: string; entityId: Id<"entities"> }[];
  }[];
};

async function displayName(ctx: QueryCtx, userId: Id<"users">): Promise<string | null> {
  const prefs = await getEffectivePrefs(ctx, userId, null);
  if (prefs.name?.trim()) return prefs.name.trim();
  const profile = await ctx.db
    .query("userProfiles")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .unique();
  const name = (profile?.metadata as Record<string, unknown> | undefined)?.name;
  return typeof name === "string" && name.trim() ? name : null;
}

async function requireClientManager(ctx: QueryCtx, userId: Id<"users">, clientId: Id<"clients">) {
  const client = await ctx.db.get("clients", clientId);
  if (!client) fail("NOT_FOUND", "Client não existe.");
  const scope = await resolveClientManagerScope(ctx, userId, clientId);
  if (scope.kind === "none") {
    fail("FORBIDDEN", "Sem permissão para gerenciar usuários deste app.");
  }
  const schema = await getAccessSchema(ctx, clientId);
  if (!schema) fail("NO_ACCESS_SCHEMA", "O client ainda não tem accessSchema.");
  return { client, scope, schema };
}

export async function listManagedAppsForUser(ctx: QueryCtx, userId: Id<"users">) {
  const entries = await listManagedClientsByUser(ctx, userId);
  const out = [];
  for (const e of entries) {
    const tenant = await ctx.db.get("tenants", e.tenantId);
    const schema = await getAccessSchema(ctx, e.client._id);
    if (!tenant || !schema) continue;
    out.push({
      tenantId: tenant._id,
      tenantName: tenant.name,
      tenantSlug: tenant.slug,
      client: {
        _id: e.client._id,
        clientId: e.client.clientId,
        name: e.client.name,
        disabled: e.client.disabled,
      },
      schema,
      scopeKind: e.scope.kind,
      managerGrants: e.scope.kind === "scoped" ? e.scope.managerGrants : [],
    });
  }
  return out;
}

export async function listScopedUsers(
  ctx: QueryCtx,
  actorUserId: Id<"users">,
  clientId: Id<"clients">,
): Promise<ScopedUserRow[]> {
  const { scope, schema } = await requireClientManager(ctx, actorUserId, clientId);
  const grants = await ctx.db
    .query("grants")
    .withIndex("by_client_user", (q) => q.eq("clientId", clientId))
    .take(MAX_ROWS);

  const byUser = new Map<Id<"users">, Doc<"grants">[]>();
  for (const g of grants) {
    if (!(await grantCoveredByManager(ctx, scope, g, schema))) continue;
    const list = byUser.get(g.userId) ?? [];
    list.push(g);
    byUser.set(g.userId, list);
  }

  const out: ScopedUserRow[] = [];
  for (const [userId, userGrants] of byUser) {
    out.push({
      userId,
      email: await getPrimaryEmail(ctx, userId),
      name: await displayName(ctx, userId),
      grants: userGrants.map((g) => ({
        _id: g._id,
        profile: g.profile,
        permissions: grantPermissions(g),
        dimensions: g.dimensions,
      })),
      suspended: await isSuspendedIn(ctx, userId, clientId),
    });
  }
  return out.sort((a, b) => (a.email ?? "").localeCompare(b.email ?? ""));
}

export async function listScopedEntities(
  ctx: QueryCtx,
  actorUserId: Id<"users">,
  clientId: Id<"clients">,
): Promise<Doc<"entities">[]> {
  const { client, scope, schema } = await requireClientManager(ctx, actorUserId, clientId);
  const all = await ctx.db
    .query("entities")
    .withIndex("by_tenant_type", (q) => q.eq("tenantId", client.tenantId))
    .take(MAX_ROWS);
  if (scope.kind === "full") return all;

  // Coleta tipos de entidades usados nas dimensões gerenciáveis e filtra pela hierarquia do gestor.
  const managerRootIds = scope.managerGrants.flatMap((m) => m.dimensions.map((d) => d.entityId));
  const usedTypes = new Set(schema.dimensions.flatMap((d) => dimensionTypes(d)));
  const out: Doc<"entities">[] = [];
  for (const entity of all) {
    if (!usedTypes.has(entity.type)) continue;
    for (const rootId of managerRootIds) {
      if (await isSelfOrDescendant(ctx, entity._id, rootId)) {
        out.push(entity);
        break;
      }
    }
  }
  return out;
}

export async function listScopedInvites(
  ctx: QueryCtx,
  actorUserId: Id<"users">,
  clientId: Id<"clients">,
): Promise<ScopedInviteRow[]> {
  const { client, scope, schema } = await requireClientManager(ctx, actorUserId, clientId);
  const open = await pendingTenantInvites(ctx, client.tenantId);
  const out: ScopedInviteRow[] = [];
  for (const invite of open) {
    const accessRows = await pendingAccessOf(ctx, invite._id);
    const forClient = accessRows.find((r) => r.clientId === clientId);
    if (!forClient) continue;
    const covered: ScopedInviteRow["grants"] = [];
    for (const g of forClient.grants) {
      if (await grantCoveredByManager(ctx, scope, g, schema)) {
        covered.push({
          profile: g.profile,
          permissions: grantPermissions(g),
          dimensions: g.dimensions,
        });
      }
    }
    if (covered.length === 0) continue;
    out.push({
      inviteId: invite._id,
      email: invite.email,
      name: invite.name ?? null,
      expiresAt: invite.expiresAt,
      grants: covered,
    });
  }
  return out.sort((a, b) => a.email.localeCompare(b.email));
}

export async function setScopedUserAccess(
  ctx: MutationCtx,
  {
    actorUserId,
    clientId,
    userId,
    grants,
    auditOrigin,
    allowNewInScope = false,
  }: {
    actorUserId: Id<"users">;
    clientId: Id<"clients">;
    userId: Id<"users">;
    grants: GrantInput[];
    auditOrigin?: string;
    allowNewInScope?: boolean;
  },
): Promise<number> {
  const { client, scope, schema } = await requireClientManager(ctx, actorUserId, clientId);
  if (!allowNewInScope) {
    await assertUserInTenant(ctx, client.tenantId, userId);
  }
  if (scope.kind === "scoped" && actorUserId === userId) {
    fail("FORBIDDEN", "Gestores delegados não podem editar os próprios acessos.");
  }
  const existing = await ctx.db
    .query("grants")
    .withIndex("by_user_client", (q) => q.eq("userId", userId).eq("clientId", clientId))
    .collect();
  if (scope.kind === "scoped" && !allowNewInScope) {
    let hasCovered = false;
    for (const g of existing) {
      if (await grantCoveredByManager(ctx, scope, g, schema)) {
        hasCovered = true;
        break;
      }
    }
    if (!hasCovered) {
      fail(
        "FORBIDDEN",
        "Usuário fora do seu escopo. Use o convite por e-mail para adicionar alguém novo.",
      );
    }
  }
  const merged = await mergeScopedGrants(ctx, scope, existing, grants, schema);
  return await setUserClientGrants(ctx, {
    actor: userActor(actorUserId),
    auditOrigin,
    clientId,
    userId,
    grants: merged,
  });
}

export async function setScopedInviteAccess(
  ctx: MutationCtx,
  {
    actorUserId,
    inviteId,
    clientId,
    grants,
    auditOrigin,
  }: {
    actorUserId: Id<"users">;
    inviteId: Id<"tenantInvites">;
    clientId: Id<"clients">;
    grants: GrantInput[];
    auditOrigin?: string;
  },
): Promise<null> {
  const { client, scope, schema } = await requireClientManager(ctx, actorUserId, clientId);
  const invite = await ctx.db.get("tenantInvites", inviteId);
  if (!invite || invite.tenantId !== client.tenantId || invite.status !== "pending") {
    fail("INVITE_NOT_PENDING", "Convite já usado, revogado ou vencido.");
  }
  const existingRow = await ctx.db
    .query("pendingAppAccess")
    .withIndex("by_invite_client", (q) => q.eq("inviteId", inviteId).eq("clientId", clientId))
    .unique();
  const merged = await mergeScopedGrants(ctx, scope, existingRow?.grants ?? [], grants, schema);
  await ctx.runMutation(internal.tenantInvites.setPendingAccess, {
    actor: userActor(actorUserId),
    auditOrigin,
    inviteId,
    clientId,
    grants: merged,
  });
  return null;
}

export const prepareInviteOrGrant = internalMutation({
  args: {
    actorUserId: v.id("users"),
    clientId: v.id("clients"),
    email: v.string(),
    grants: v.array(v.object(grantInput)),
    auditOrigin: v.optional(v.string()),
  },
  handler: async (
    ctx,
    { actorUserId, clientId, email, grants, auditOrigin },
  ): Promise<
    | { kind: "granted"; userId: Id<"users"> }
    | { kind: "existing_invite"; inviteId: Id<"tenantInvites"> }
    | { kind: "needs_invite"; tenantId: Id<"tenants">; email: string }
  > => {
    if (grants.length === 0) {
      fail("INVALID_REQUEST", "Informe ao menos um acesso para convidar.");
    }
    const { client, scope, schema } = await requireClientManager(ctx, actorUserId, clientId);
    // Valida sintaxe do schema + limites do gestor antes de qualquer escrita.
    await validateGrantSet(ctx, client, grants);
    for (const g of grants) {
      const ok = await grantCoveredByManager(
        ctx,
        scope,
        {
          profile: g.profile,
          permissions: g.permissions,
          dimensions: g.dimensions ?? [],
        },
        schema,
      );
      if (!ok) fail("FORBIDDEN", "Você só pode conceder acessos dentro do seu escopo.");
    }

    const normalized = normalizeEmail(email);
    const existingUserId = await findUserIdByEmail(ctx, normalized);
    if (existingUserId && (await belongsToTenant(ctx, client.tenantId, existingUserId))) {
      await setScopedUserAccess(ctx, {
        actorUserId,
        clientId,
        userId: existingUserId,
        grants,
        auditOrigin,
        allowNewInScope: true,
      });
      return { kind: "granted", userId: existingUserId };
    }

    const open = (await pendingTenantInvites(ctx, client.tenantId)).find(
      (i) => i.email === normalized,
    );
    if (open) {
      await setScopedInviteAccess(ctx, {
        actorUserId,
        inviteId: open._id,
        clientId,
        grants,
        auditOrigin,
      });
      return { kind: "existing_invite", inviteId: open._id };
    }

    return { kind: "needs_invite", tenantId: client.tenantId, email: normalized };
  },
});

export const setScopedInviteAccessInternal = internalMutation({
  args: {
    actorUserId: v.id("users"),
    inviteId: v.id("tenantInvites"),
    clientId: v.id("clients"),
    grants: v.array(v.object(grantInput)),
    auditOrigin: v.optional(v.string()),
  },
  handler: async (ctx, args) => await setScopedInviteAccess(ctx, args),
});

export async function runInviteOrGrantScoped(
  ctx: ActionCtx,
  {
    actorUserId,
    clientId,
    email,
    name,
    grants,
    auditOrigin,
  }: {
    actorUserId: Id<"users">;
    clientId: Id<"clients">;
    email: string;
    name?: string;
    grants: GrantInput[];
    auditOrigin?: string;
  },
): Promise<
  | { kind: "granted"; userId: Id<"users"> }
  | { kind: "invited"; inviteId: Id<"tenantInvites">; link: string | null; emailSent: boolean }
> {
  const prep = await ctx.runMutation(internal.delegatedUsers.prepareInviteOrGrant, {
    actorUserId,
    clientId,
    email,
    grants,
    auditOrigin,
  });
  if (prep.kind === "granted") return { kind: "granted", userId: prep.userId };
  if (prep.kind === "existing_invite") {
    return { kind: "invited", inviteId: prep.inviteId, link: null, emailSent: false };
  }

  const { inviteId, link, emailSent } = await ctx.runAction(internal.tenantInvites.send, {
    actor: userActor(actorUserId),
    auditOrigin,
    invitedBy: actorUserId,
    tenantId: prep.tenantId,
    email: prep.email,
    name,
    forProfile: grants.length === 1 ? { clientId, profile: grants[0]!.profile } : undefined,
  });
  await ctx.runMutation(internal.delegatedUsers.setScopedInviteAccessInternal, {
    actorUserId,
    inviteId,
    clientId,
    grants,
    auditOrigin,
  });
  return { kind: "invited", inviteId, link, emailSent };
}

// Wrappers internos para o router HTTP usar com token do usuário.
export const listManagedAppsInternal = internalQuery({
  args: { userId: v.id("users") },
  handler: async (ctx, { userId }) => await listManagedAppsForUser(ctx, userId),
});

export const listScopedUsersInternal = internalQuery({
  args: { actorUserId: v.id("users"), clientId: v.id("clients") },
  handler: async (ctx, { actorUserId, clientId }) =>
    await listScopedUsers(ctx, actorUserId, clientId),
});

export const listScopedInvitesInternal = internalQuery({
  args: { actorUserId: v.id("users"), clientId: v.id("clients") },
  handler: async (ctx, { actorUserId, clientId }) =>
    await listScopedInvites(ctx, actorUserId, clientId),
});

export const listScopedEntitiesInternal = internalQuery({
  args: { actorUserId: v.id("users"), clientId: v.id("clients") },
  handler: async (ctx, { actorUserId, clientId }) =>
    await listScopedEntities(ctx, actorUserId, clientId),
});

export const setScopedUserAccessInternal = internalMutation({
  args: {
    actorUserId: v.id("users"),
    clientId: v.id("clients"),
    userId: v.id("users"),
    grants: v.array(v.object(grantInput)),
    auditOrigin: v.optional(v.string()),
  },
  handler: async (ctx, args) => await setScopedUserAccess(ctx, args),
});

export const verifyCaller = internalQuery({
  args: {},
  handler: async (ctx) => await requireVerifiedUser(ctx),
});

export type { ClientManagerScope };
