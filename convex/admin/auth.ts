import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { internalQuery, type QueryCtx } from "../_generated/server";
import { getAccessSchema } from "../accessSchema";
import { assertPermanentSession, getAuthSession } from "../authSession";
import { fail } from "../lib/errors";
import type { Actor } from "../lib/validators";

/**
 * Garante sessão autenticada e sem MFA pendente (usa `getAuthSession` da T4).
 * Lança `UNAUTHENTICATED` ou `MFA_REQUIRED`.
 */
export async function requireVerifiedUser(ctx: QueryCtx): Promise<Id<"users">> {
  const session = await getAuthSession(ctx);
  if (session === null) {
    fail("UNAUTHENTICATED", "Autenticação necessária.");
  }
  if (session.mfaPending) {
    fail("MFA_REQUIRED", "Verificação MFA pendente.");
  }
  return session.userId;
}

/**
 * Para administrar (painel e funções de admin): sessão verificada que NÃO veio do Google (#28).
 * Lança `STRONG_LOGIN_REQUIRED` para quem entrou pelo Google: precisa de senha ou passkey.
 */
export async function requireStrongUser(ctx: QueryCtx): Promise<Id<"users">> {
  const userId = await requireVerifiedUser(ctx);
  if (await isGoogleSession(ctx)) {
    fail("STRONG_LOGIN_REQUIRED", "O painel exige login com senha ou passkey.");
  }
  return userId;
}

/** A sessão atual foi aberta pelo Google? */
export async function isGoogleSession(ctx: QueryCtx): Promise<boolean> {
  return (await getAuthSession(ctx))?.authMethod === "google";
}

export async function isSuperAdminUser(ctx: QueryCtx, userId: Id<"users">): Promise<boolean> {
  const row = await ctx.db
    .query("superAdmins")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .unique();
  return row !== null;
}

export async function assertUserIsSuperAdmin(
  ctx: QueryCtx,
  userId: Id<"users">,
): Promise<Id<"users">> {
  if (!(await isSuperAdminUser(ctx, userId))) {
    fail("FORBIDDEN", "Acesso restrito a super admin.");
  }
  return userId;
}

export async function requireSuperAdmin(ctx: QueryCtx): Promise<Id<"users">> {
  const userId = await requireStrongUser(ctx);
  return await assertUserIsSuperAdmin(ctx, userId);
}

export async function assertUserIsTenantAdmin(
  ctx: QueryCtx,
  userId: Id<"users">,
  tenantId: Id<"tenants">,
): Promise<{ userId: Id<"users">; isSuperAdmin: boolean }> {
  if (await isSuperAdminUser(ctx, userId)) {
    return { userId, isSuperAdmin: true };
  }
  const membership = await ctx.db
    .query("tenantMembers")
    .withIndex("by_tenant_user", (q) => q.eq("tenantId", tenantId).eq("userId", userId))
    .unique();
  if (!membership || membership.role !== "admin") {
    fail("FORBIDDEN", "Acesso restrito a administradores do tenant.");
  }
  return { userId, isSuperAdmin: false };
}

export async function requireTenantAdmin(
  ctx: QueryCtx,
  tenantId: Id<"tenants">,
): Promise<{ userId: Id<"users">; isSuperAdmin: boolean }> {
  const userId = await requireStrongUser(ctx);
  return await assertUserIsTenantAdmin(ctx, userId, tenantId);
}

export async function assertUserIsClientAdmin(
  ctx: QueryCtx,
  userId: Id<"users">,
  clientId: Id<"clients">,
): Promise<{ userId: Id<"users">; isSuperAdmin: boolean; client: Doc<"clients"> }> {
  const client = await ctx.db.get("clients", clientId);
  if (!client) {
    fail("NOT_FOUND", "Client não existe.");
  }
  const authz = await assertUserIsTenantAdmin(ctx, userId, client.tenantId);
  return { ...authz, client };
}

export async function requireClientAdmin(
  ctx: QueryCtx,
  clientId: Id<"clients">,
): Promise<{ userId: Id<"users">; isSuperAdmin: boolean; client: Doc<"clients"> }> {
  const userId = await requireStrongUser(ctx);
  return await assertUserIsClientAdmin(ctx, userId, clientId);
}

/**
 * Perfil com `managesUsers` administra pessoas do app: dar esse perfil é promover
 * administrador, e a sessão temporária não faz (#31).
 */
export async function assertCanGrantProfiles(
  ctx: QueryCtx,
  clientId: Id<"clients">,
  profiles: readonly string[],
): Promise<void> {
  if ((await getAuthSession(ctx))?.temporaryUntil === undefined) return;
  const schema = await getAccessSchema(ctx, clientId);
  const managers = new Set(schema?.profiles.filter((p) => p.managesUsers).map((p) => p.key));
  if (profiles.some((p) => managers.has(p))) await assertPermanentSession(ctx);
}

/** O mesmo, para actions. */
export const checkCanGrantProfiles = internalQuery({
  args: { clientId: v.id("clients"), profiles: v.array(v.string()) },
  handler: async (ctx, { clientId, profiles }): Promise<null> => {
    await assertCanGrantProfiles(ctx, clientId, profiles);
    return null;
  },
});

export function userActor(userId: Id<"users">): Actor {
  return { type: "user", userId };
}

/** Usado por actions públicas para checar autorização de tenant admin. */
export const assertTenantAdmin = internalQuery({
  args: { tenantId: v.id("tenants") },
  handler: async (ctx, { tenantId }) => {
    return await requireTenantAdmin(ctx, tenantId);
  },
});

/** Usado por actions públicas para checar autorização de client admin. */
export const assertClientAdmin = internalQuery({
  args: { clientId: v.id("clients") },
  handler: async (ctx, { clientId }) => {
    const { userId, isSuperAdmin, client } = await requireClientAdmin(ctx, clientId);
    return { userId, isSuperAdmin, tenantId: client.tenantId };
  },
});
