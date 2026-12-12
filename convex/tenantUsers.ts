// Usuários de um tenant, para a tela central de usuários (#26) e o MCP.
// Usuário do tenant = membro (admin/member) ou quem tem grant ou pedido de acesso
// em algum app do tenant. A identidade é global; o tenant só agrupa.
import type { Doc, Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { getAccessSchema } from "./accessSchema";
import { fail } from "./lib/errors";
import { getPrimaryEmail } from "./lib/userEmails";
import { isSuspendedIn } from "./suspension";
import { getEffectivePrefs } from "./userPrefs";
import { pendingAccessOf, pendingTenantInvites } from "./tenantInvites";

/** Teto de linhas lidas por tenant no MVP (poucos usuários por tenant). */
const MAX_ROWS = 5000;

export type TenantUserRow = {
  userId: Id<"users">;
  email: string | null;
  name: string | null;
  role: "admin" | "member" | null;
  /** Apps em que tem ao menos um grant. */
  apps: number;
  /** Apps em que pediu acesso e espera decisão. */
  pending: number;
};

/** Nome escolhido em Minha conta; sem ele, o do cadastro. */
export async function displayName(ctx: QueryCtx, userId: Id<"users">): Promise<string | null> {
  const prefs = await getEffectivePrefs(ctx, userId, null);
  if (prefs.name?.trim()) return prefs.name.trim();
  const profile = await ctx.db
    .query("userProfiles")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .unique();
  const name = (profile?.metadata as Record<string, unknown> | undefined)?.name;
  return typeof name === "string" && name.trim() ? name : null;
}

export async function listTenantUsers(
  ctx: QueryCtx,
  tenantId: Id<"tenants">,
): Promise<TenantUserRow[]> {
  const rows = new Map<Id<"users">, Omit<TenantUserRow, "email" | "name">>();
  const row = (userId: Id<"users">) => {
    let r = rows.get(userId);
    if (!r) {
      r = { userId, role: null, apps: 0, pending: 0 };
      rows.set(userId, r);
    }
    return r;
  };
  const members = await ctx.db
    .query("tenantMembers")
    .withIndex("by_tenant_user", (q) => q.eq("tenantId", tenantId))
    .take(MAX_ROWS);
  for (const m of members) row(m.userId).role = m.role;

  const grants = await ctx.db
    .query("grants")
    .withIndex("by_tenant", (q) => q.eq("tenantId", tenantId))
    .take(MAX_ROWS);
  const appsByUser = new Map<Id<"users">, Set<Id<"clients">>>();
  for (const g of grants) {
    row(g.userId);
    const set = appsByUser.get(g.userId) ?? new Set();
    set.add(g.clientId);
    appsByUser.set(g.userId, set);
  }
  for (const [userId, set] of appsByUser) row(userId).apps = set.size;

  const access = await ctx.db
    .query("clientAccess")
    .withIndex("by_tenant", (q) => q.eq("tenantId", tenantId))
    .take(MAX_ROWS);
  for (const a of access) {
    const r = row(a.userId);
    if (a.status === "pending") r.pending += 1;
  }

  const out: TenantUserRow[] = [];
  for (const r of rows.values()) {
    out.push({
      ...r,
      email: await getPrimaryEmail(ctx, r.userId),
      name: await displayName(ctx, r.userId),
    });
  }
  return out.sort((a, b) => (a.email ?? "").localeCompare(b.email ?? ""));
}

export type UserAppAccess = {
  client: Pick<Doc<"clients">, "_id" | "clientId" | "name" | "disabled" | "signupMode">;
  schema: Doc<"accessSchemas"> | null;
  grants: Doc<"grants">[];
  access: Pick<Doc<"clientAccess">, "_id" | "status" | "requestedAt"> | null;
  /** Acesso mantido, mas login recusado até reativar. */
  suspended: boolean;
};

/** Se o usuário tem alguma ligação com o tenant (membro, grant ou pedido). */
export async function belongsToTenant(ctx: QueryCtx, tenantId: Id<"tenants">, userId: Id<"users">) {
  const member = await ctx.db
    .query("tenantMembers")
    .withIndex("by_tenant_user", (q) => q.eq("tenantId", tenantId).eq("userId", userId))
    .unique();
  if (member) return true;
  const grants = await ctx.db
    .query("grants")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .take(MAX_ROWS);
  if (grants.some((g) => g.tenantId === tenantId)) return true;
  const clients = await ctx.db
    .query("clients")
    .withIndex("by_tenant", (q) => q.eq("tenantId", tenantId))
    .take(500);
  for (const c of clients) {
    const a = await ctx.db
      .query("clientAccess")
      .withIndex("by_user_client", (q) => q.eq("userId", userId).eq("clientId", c._id))
      .unique();
    if (a) return true;
  }
  return false;
}

/** Todos os apps do tenant e o acesso do usuário em cada um (painel lateral). */
export async function userAccessOverview(
  ctx: QueryCtx,
  tenantId: Id<"tenants">,
  userId: Id<"users">,
): Promise<{
  user: { userId: Id<"users">; email: string | null; name: string | null };
  apps: UserAppAccess[];
}> {
  if (!(await ctx.db.get("users", userId)) || !(await belongsToTenant(ctx, tenantId, userId))) {
    fail("NOT_FOUND", "Usuário não encontrado neste tenant.");
  }
  const clients = await ctx.db
    .query("clients")
    .withIndex("by_tenant", (q) => q.eq("tenantId", tenantId))
    .take(500);
  const apps: UserAppAccess[] = [];
  for (const c of clients) {
    const grants = await ctx.db
      .query("grants")
      .withIndex("by_user_client", (q) => q.eq("userId", userId).eq("clientId", c._id))
      .collect();
    const access = await ctx.db
      .query("clientAccess")
      .withIndex("by_user_client", (q) => q.eq("userId", userId).eq("clientId", c._id))
      .unique();
    apps.push({
      client: {
        _id: c._id,
        clientId: c.clientId,
        name: c.name,
        disabled: c.disabled,
        signupMode: c.signupMode,
      },
      schema: await getAccessSchema(ctx, c._id),
      grants,
      access: access
        ? { _id: access._id, status: access.status, requestedAt: access.requestedAt }
        : null,
      suspended: await isSuspendedIn(ctx, userId, c._id),
    });
  }
  apps.sort((a, b) => a.client.name.localeCompare(b.client.name));
  return {
    user: {
      userId,
      email: await getPrimaryEmail(ctx, userId),
      name: await displayName(ctx, userId),
    },
    apps,
  };
}

export type InviteRow = {
  inviteId: Id<"tenantInvites">;
  email: string;
  name: string | null;
  expiresAt: number;
  /** Apps com acesso já configurado para quando aceitar. */
  apps: number;
};

export async function listInviteRows(ctx: QueryCtx, tenantId: Id<"tenants">): Promise<InviteRow[]> {
  const out: InviteRow[] = [];
  for (const i of await pendingTenantInvites(ctx, tenantId)) {
    out.push({
      inviteId: i._id,
      email: i.email,
      name: i.name ?? null,
      expiresAt: i.expiresAt,
      apps: (await pendingAccessOf(ctx, i._id)).length,
    });
  }
  return out.sort((a, b) => a.email.localeCompare(b.email));
}

/** Painel lateral do convidado: todos os apps com o acesso que valerá no aceite. */
export async function inviteAccessOverview(ctx: QueryCtx, inviteId: Id<"tenantInvites">) {
  const invite = await ctx.db.get("tenantInvites", inviteId);
  if (!invite) fail("NOT_FOUND", "Convite não existe.");
  const pending = await pendingAccessOf(ctx, inviteId);
  const clients = await ctx.db
    .query("clients")
    .withIndex("by_tenant", (q) => q.eq("tenantId", invite.tenantId))
    .take(500);
  const apps = [];
  for (const c of clients) {
    apps.push({
      client: {
        _id: c._id,
        clientId: c.clientId,
        name: c.name,
        disabled: c.disabled,
        signupMode: c.signupMode,
      },
      schema: await getAccessSchema(ctx, c._id),
      grants: pending.find((p) => p.clientId === c._id)?.grants ?? [],
    });
  }
  apps.sort((a, b) => a.client.name.localeCompare(b.client.name));
  return {
    invite: {
      inviteId,
      tenantId: invite.tenantId,
      email: invite.email,
      name: invite.name ?? null,
      status: invite.status,
      expiresAt: invite.expiresAt,
    },
    apps,
  };
}

/** Confere que a pessoa tem ligação com o tenant (para ações do admin sobre ela). */
export async function assertUserInTenant(
  ctx: QueryCtx,
  tenantId: Id<"tenants">,
  userId: Id<"users">,
) {
  if (!(await ctx.db.get("users", userId)) || !(await belongsToTenant(ctx, tenantId, userId))) {
    fail("NOT_FOUND", "Usuário não encontrado neste tenant.");
  }
}
