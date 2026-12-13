// Acesso em lote por app (tela de client e MCP). A tela resolve cada linha num grant
// final; aqui só se valida e grava pelos caminhos de sempre (`setUserClientGrants` e
// `setInvitePendingGrants`), numa mutação só: uma linha que falha desfaz o lote.
import { ConvexError, v, type Infer } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import {
  internalMutation,
  internalQuery,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { getAccessSchema } from "./accessSchema";
import {
  grantKey,
  listGrants,
  setUserClientGrants,
  validateGrantInput,
  type GrantInput,
  type NormalizedGrant,
} from "./grants";
import { findGrantConflict } from "./lib/accessSchemaRules";
import { fail } from "./lib/errors";
import { grantInput, grantPermissions } from "./lib/grantInput";
import { getPrimaryEmail } from "./lib/userEmails";
import { actor, type Actor } from "./lib/validators";
import { isSuspendedIn } from "./suspension";
import { setInvitePendingGrants } from "./tenantInvites";
import { belongsToTenant, displayName } from "./tenantUsers";

/** Teto de pessoas por lote: cabe numa mutação com folga. */
export const BULK_MAX = 200;
const MAX_ROWS = 5000;

export const bulkTarget = v.union(
  v.object({ userId: v.id("users") }),
  v.object({ inviteId: v.id("tenantInvites") }),
);
export const bulkAddLine = v.object({
  target: bulkTarget,
  grant: v.object(grantInput),
  /** `add` (padrão) soma aos grants da pessoa; `replace` fica só com este. */
  mode: v.optional(v.union(v.literal("add"), v.literal("replace"))),
});
export const bulkRevokeItem = v.union(
  v.object({ grantId: v.id("grants") }),
  v.object({ inviteId: v.id("tenantInvites"), grantKey: v.string() }),
);
type Target = Infer<typeof bulkTarget>;
type AddLine = Infer<typeof bulkAddLine>;
type RevokeItem = Infer<typeof bulkRevokeItem>;

const targetKey = (t: Target) => ("userId" in t ? `u:${t.userId}` : `i:${t.inviteId}`);
const toInput = (g: NormalizedGrant): GrantInput => ({
  profile: g.profile,
  permissions: g.permissions,
  dimensions: g.dimensions,
});
const errorInfo = (e: unknown): { code: string; message: string } => {
  if (e instanceof ConvexError) {
    const data = e.data as { code?: string; message?: string };
    return { code: data.code ?? "ERROR", message: data.message ?? String(e.message) };
  }
  return { code: "ERROR", message: e instanceof Error ? e.message : String(e) };
};
/** Erro de uma linha do lote: o índice volta para a tela marcar a linha. */
function lineFail(line: number, e: unknown): never {
  const { code, message } = errorInfo(e);
  throw new ConvexError({
    code: "BULK_LINE",
    message: `Linha ${line + 1}: ${message} (${code})`,
    line,
    cause: code,
  });
}

async function getClient(ctx: QueryCtx, clientId: Id<"clients">) {
  const client = await ctx.db.get("clients", clientId);
  if (!client) fail("NOT_FOUND", "Client não existe.");
  return client;
}

async function openInvite(ctx: QueryCtx, client: Doc<"clients">, inviteId: Id<"tenantInvites">) {
  const invite = await ctx.db.get("tenantInvites", inviteId);
  if (
    !invite ||
    invite.tenantId !== client.tenantId ||
    invite.status !== "pending" ||
    invite.expiresAt <= Date.now()
  ) {
    fail("INVITE_NOT_PENDING", "Convite já usado, revogado ou vencido.");
  }
  return invite;
}

async function pendingRow(ctx: QueryCtx, inviteId: Id<"tenantInvites">, clientId: Id<"clients">) {
  return await ctx.db
    .query("pendingAppAccess")
    .withIndex("by_invite_client", (q) => q.eq("inviteId", inviteId).eq("clientId", clientId))
    .unique();
}

/** Grants atuais da pessoa no app (usuário: grants; convidado: acesso guardado). */
async function currentGrants(
  ctx: QueryCtx,
  client: Doc<"clients">,
  target: Target,
): Promise<NormalizedGrant[]> {
  if ("userId" in target) {
    if (!(await belongsToTenant(ctx, client.tenantId, target.userId))) {
      fail("NOT_IN_TENANT", "A pessoa não faz parte deste tenant.");
    }
    return (await listGrants(ctx, target.userId, client._id)).map((g) => ({
      profile: g.profile,
      permissions: grantPermissions(g),
      dimensions: g.dimensions,
    }));
  }
  await openInvite(ctx, client, target.inviteId);
  return ((await pendingRow(ctx, target.inviteId, client._id))?.grants ?? []).map((g) => ({
    profile: g.profile,
    permissions: grantPermissions(g),
    dimensions: g.dimensions,
  }));
}

function assertBatch(targets: Target[]) {
  if (targets.length > BULK_MAX) fail("BULK_LIMIT", `No máximo ${BULK_MAX} pessoas por lote.`);
  const seen = new Set<string>();
  for (const t of targets) {
    const k = targetKey(t);
    if (seen.has(k)) fail("BULK_REPEATED", "A mesma pessoa aparece duas vezes no lote.");
    seen.add(k);
  }
}

/** Quantos grants de cada perfil `atLeastOne` existem hoje no app (só usuários). */
async function holdersByProfile(ctx: QueryCtx, client: Doc<"clients">) {
  const schema = await getAccessSchema(ctx, client._id);
  const guarded = new Set(schema?.profiles.filter((p) => p.atLeastOne).map((p) => p.key) ?? []);
  const counts = new Map<string, number>();
  if (guarded.size === 0) return counts;
  const grants = await ctx.db
    .query("grants")
    .withIndex("by_client_user", (q) => q.eq("clientId", client._id))
    .take(MAX_ROWS);
  for (const g of grants) {
    if (guarded.has(g.profile)) counts.set(g.profile, (counts.get(g.profile) ?? 0) + 1);
  }
  return counts;
}

// ---- Lista ----------------------------------------------------------------------

type GrantFields = Pick<NormalizedGrant, "profile" | "permissions" | "dimensions">;
export type AppAccessRow =
  | ({
      kind: "user";
      grantId: Id<"grants">;
      userId: Id<"users">;
      email: string | null;
      name: string | null;
      suspended: boolean;
    } & GrantFields)
  | ({
      kind: "invite";
      inviteId: Id<"tenantInvites">;
      grantKey: string;
      email: string;
      name: string | null;
    } & GrantFields);

export async function listAppAccessRows(
  ctx: QueryCtx,
  client: Doc<"clients">,
): Promise<AppAccessRow[]> {
  const rows: AppAccessRow[] = [];
  const grants = await ctx.db
    .query("grants")
    .withIndex("by_client_user", (q) => q.eq("clientId", client._id))
    .take(MAX_ROWS);
  const people = new Map<
    Id<"users">,
    { email: string | null; name: string | null; suspended: boolean }
  >();
  for (const g of grants) {
    let p = people.get(g.userId);
    if (!p) {
      p = {
        email: await getPrimaryEmail(ctx, g.userId),
        name: await displayName(ctx, g.userId),
        suspended: await isSuspendedIn(ctx, g.userId, client._id),
      };
      people.set(g.userId, p);
    }
    rows.push({
      kind: "user",
      grantId: g._id,
      userId: g.userId,
      ...p,
      profile: g.profile,
      permissions: grantPermissions(g),
      dimensions: g.dimensions,
    });
  }
  const pending = await ctx.db
    .query("pendingAppAccess")
    .withIndex("by_client", (q) => q.eq("clientId", client._id))
    .take(MAX_ROWS);
  for (const row of pending) {
    const invite = await ctx.db.get("tenantInvites", row.inviteId);
    if (!invite || invite.status !== "pending" || invite.expiresAt <= Date.now()) continue;
    for (const g of row.grants) {
      rows.push({
        kind: "invite",
        inviteId: invite._id,
        grantKey: grantKey(g),
        email: invite.email,
        name: invite.name ?? null,
        profile: g.profile,
        permissions: grantPermissions(g),
        dimensions: g.dimensions,
      });
    }
  }
  return rows.sort((a, b) => (a.email ?? "").localeCompare(b.email ?? ""));
}

export const listAppAccess = internalQuery({
  args: { clientId: v.id("clients") },
  handler: async (ctx, { clientId }) =>
    await listAppAccessRows(ctx, await getClient(ctx, clientId)),
});

// ---- Adicionar ------------------------------------------------------------------

export type AddPreviewStatus = "ok" | "duplicate" | "exclusive_conflict" | "suspended" | "invalid";
export type AddPreviewLine = {
  line: number;
  status: AddPreviewStatus;
  /** Grants que a pessoa já tem no app. */
  existing: number;
  code?: string;
  message?: string;
};

export async function previewAddLines(
  ctx: QueryCtx,
  client: Doc<"clients">,
  lines: AddLine[],
): Promise<AddPreviewLine[]> {
  if (lines.length > BULK_MAX) fail("BULK_LIMIT", `No máximo ${BULK_MAX} pessoas por lote.`);
  const holders = await holdersByProfile(ctx, client);
  const out: AddPreviewLine[] = [];
  for (const [line, l] of lines.entries()) {
    let existing: NormalizedGrant[] = [];
    try {
      existing = await currentGrants(ctx, client, l.target);
      if ("userId" in l.target && (await isSuspendedIn(ctx, l.target.userId, client._id))) {
        out.push({ line, status: "suspended", existing: existing.length });
        continue;
      }
      const { grant, schema } = await validateGrantInput(ctx, client, l.grant);
      if (l.mode === "replace") {
        if ("userId" in l.target) {
          for (const g of existing) {
            const left = holders.get(g.profile);
            if (left === undefined || g.profile === grant.profile) continue;
            holders.set(g.profile, left - 1);
            if (left - 1 <= 0) {
              fail(
                "LAST_HOLDER",
                `O app precisa de pelo menos uma pessoa com o perfil "${g.profile}".`,
              );
            }
          }
        }
        out.push({ line, status: "ok", existing: existing.length });
        continue;
      }
      const conflict = findGrantConflict(schema.profiles, grant, existing);
      out.push({
        line,
        status:
          conflict === "DUPLICATE_GRANT"
            ? "duplicate"
            : conflict === "EXCLUSIVE_CONFLICT"
              ? "exclusive_conflict"
              : "ok",
        existing: existing.length,
      });
    } catch (e) {
      out.push({ line, status: "invalid", existing: existing.length, ...errorInfo(e) });
    }
  }
  return out;
}

export const previewAdd = internalQuery({
  args: { clientId: v.id("clients"), lines: v.array(bulkAddLine) },
  handler: async (ctx, { clientId, lines }) =>
    await previewAddLines(ctx, await getClient(ctx, clientId), lines),
});

export async function applyAddLines(
  ctx: MutationCtx,
  {
    actor,
    auditOrigin,
    client,
    lines,
  }: { actor: Actor; auditOrigin?: string; client: Doc<"clients">; lines: AddLine[] },
): Promise<{ batchId: string; applied: number }> {
  assertBatch(lines.map((l) => l.target));
  const batchId = crypto.randomUUID();
  for (const [line, l] of lines.entries()) {
    try {
      const existing = await currentGrants(ctx, client, l.target);
      const grants = l.mode === "replace" ? [l.grant] : [...existing.map(toInput), l.grant];
      if ("userId" in l.target) {
        if (await isSuspendedIn(ctx, l.target.userId, client._id)) {
          fail("SUSPENDED", "A pessoa está suspensa neste app.");
        }
        await setUserClientGrants(ctx, {
          actor,
          auditOrigin,
          clientId: client._id,
          userId: l.target.userId,
          grants,
          batchId,
        });
      } else {
        await setInvitePendingGrants(ctx, {
          actor,
          auditOrigin,
          inviteId: l.target.inviteId,
          clientId: client._id,
          grants,
          batchId,
        });
      }
    } catch (e) {
      lineFail(line, e);
    }
  }
  return { batchId, applied: lines.length };
}

export const applyAdd = internalMutation({
  args: {
    actor,
    auditOrigin: v.optional(v.string()),
    clientId: v.id("clients"),
    lines: v.array(bulkAddLine),
  },
  handler: async (ctx, { clientId, ...args }) =>
    await applyAddLines(ctx, { ...args, client: await getClient(ctx, clientId) }),
});

// ---- Revogar --------------------------------------------------------------------

type RevokeGroup = { target: Target; firstItem: number; remove: Set<string> };

/** Agrupa os itens por pessoa; item de outro app ou inexistente é erro da linha. */
async function groupRevoke(ctx: QueryCtx, client: Doc<"clients">, items: RevokeItem[]) {
  const groups = new Map<string, RevokeGroup>();
  for (const [item, it] of items.entries()) {
    let target: Target;
    let key: string;
    if ("grantId" in it) {
      const g = await ctx.db.get("grants", it.grantId);
      if (!g || g.clientId !== client._id)
        lineFail(
          item,
          new ConvexError({ code: "NOT_FOUND", message: "Acesso não existe neste app." }),
        );
      target = { userId: g.userId };
      key = grantKey(g);
    } else {
      target = { inviteId: it.inviteId };
      key = it.grantKey;
    }
    const k = targetKey(target);
    const group = groups.get(k) ?? { target, firstItem: item, remove: new Set<string>() };
    group.remove.add(key);
    groups.set(k, group);
  }
  if (groups.size > BULK_MAX) fail("BULK_LIMIT", `No máximo ${BULK_MAX} pessoas por lote.`);
  return [...groups.values()];
}

export type RevokePreview = {
  people: {
    target: Target;
    email: string | null;
    removes: number;
    remaining: number;
    /** Fica sem nenhum acesso: a sessão no app cai. */
    losesAll: boolean;
  }[];
  errors: { item: number; code: string; message: string }[];
};

export async function previewRevokeItems(
  ctx: QueryCtx,
  client: Doc<"clients">,
  items: RevokeItem[],
): Promise<RevokePreview> {
  const errors: RevokePreview["errors"] = [];
  let groups: RevokeGroup[];
  try {
    groups = await groupRevoke(ctx, client, items);
  } catch (e) {
    const info = errorInfo(e);
    const line = e instanceof ConvexError ? (e.data as { line?: number }).line : undefined;
    return { people: [], errors: [{ item: line ?? 0, ...info }] };
  }
  const holders = await holdersByProfile(ctx, client);
  const people: RevokePreview["people"] = [];
  for (const g of groups) {
    try {
      const existing = await currentGrants(ctx, client, g.target);
      const removed = existing.filter((x) => g.remove.has(grantKey(x)));
      for (const r of removed) {
        const left = holders.get(r.profile);
        if (left === undefined) continue;
        holders.set(r.profile, left - 1);
        if (left - 1 <= 0) {
          errors.push({
            item: g.firstItem,
            code: "LAST_HOLDER",
            message: `O app precisa de pelo menos uma pessoa com o perfil "${r.profile}".`,
          });
        }
      }
      const remaining = existing.length - removed.length;
      people.push({
        target: g.target,
        email:
          "userId" in g.target
            ? await getPrimaryEmail(ctx, g.target.userId)
            : ((await ctx.db.get("tenantInvites", g.target.inviteId))?.email ?? null),
        removes: removed.length,
        remaining,
        losesAll: remaining === 0,
      });
    } catch (e) {
      errors.push({ item: g.firstItem, ...errorInfo(e) });
    }
  }
  return { people, errors };
}

export const previewRevoke = internalQuery({
  args: { clientId: v.id("clients"), items: v.array(bulkRevokeItem) },
  handler: async (ctx, { clientId, items }) =>
    await previewRevokeItems(ctx, await getClient(ctx, clientId), items),
});

export async function applyRevokeItems(
  ctx: MutationCtx,
  {
    actor,
    auditOrigin,
    client,
    items,
  }: { actor: Actor; auditOrigin?: string; client: Doc<"clients">; items: RevokeItem[] },
): Promise<{ batchId: string; people: number }> {
  const groups = await groupRevoke(ctx, client, items);
  const batchId = crypto.randomUUID();
  for (const g of groups) {
    try {
      const existing = await currentGrants(ctx, client, g.target);
      const grants = existing.filter((x) => !g.remove.has(grantKey(x))).map(toInput);
      if ("userId" in g.target) {
        await setUserClientGrants(ctx, {
          actor,
          auditOrigin,
          clientId: client._id,
          userId: g.target.userId,
          grants,
          batchId,
        });
      } else {
        await setInvitePendingGrants(ctx, {
          actor,
          auditOrigin,
          inviteId: g.target.inviteId,
          clientId: client._id,
          grants,
          batchId,
        });
      }
    } catch (e) {
      lineFail(g.firstItem, e);
    }
  }
  return { batchId, people: groups.length };
}

export const applyRevoke = internalMutation({
  args: {
    actor,
    auditOrigin: v.optional(v.string()),
    clientId: v.id("clients"),
    items: v.array(bulkRevokeItem),
  },
  handler: async (ctx, { clientId, ...args }) =>
    await applyRevokeItems(ctx, { ...args, client: await getClient(ctx, clientId) }),
});
