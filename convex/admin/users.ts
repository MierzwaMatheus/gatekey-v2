import { v } from "convex/values";
import { internal } from "../_generated/api";
import { mutation, query } from "../_generated/server";
import { grantInput } from "../lib/grantInput";
import { listTenantUsers, userAccessOverview } from "../tenantUsers";
import { requireClientAdmin, requireTenantAdmin, userActor } from "./auth";

/** Usuários do tenant (tela central de usuários, #26). */
export const listByTenant = query({
  args: { tenantId: v.id("tenants") },
  handler: async (ctx, { tenantId }) => {
    await requireTenantAdmin(ctx, tenantId);
    return await listTenantUsers(ctx, tenantId);
  },
});

/** Painel lateral: todos os apps do tenant e o acesso do usuário em cada um. */
export const overview = query({
  args: { tenantId: v.id("tenants"), userId: v.id("users") },
  handler: async (ctx, { tenantId, userId }) => {
    await requireTenantAdmin(ctx, tenantId);
    return await userAccessOverview(ctx, tenantId, userId);
  },
});

/** Grava de uma vez os acessos do usuário num app (lista vazia = sem acesso). */
export const setAppAccess = mutation({
  args: {
    clientId: v.id("clients"),
    userId: v.id("users"),
    grants: v.array(v.object(grantInput)),
  },
  handler: async (ctx, args): Promise<number> => {
    const { userId: adminUserId } = await requireClientAdmin(ctx, args.clientId);
    return await ctx.runMutation(internal.grants.setForUserClient, {
      actor: userActor(adminUserId),
      ...args,
    });
  },
});

/** Suspende a pessoa no app: mantém o acesso configurado, recusa login e refresh. */
export const suspend = mutation({
  args: { clientId: v.id("clients"), userId: v.id("users"), reason: v.optional(v.string()) },
  handler: async (ctx, args): Promise<null> => {
    const { userId: adminUserId } = await requireClientAdmin(ctx, args.clientId);
    await ctx.runMutation(internal.suspension.suspend, { actor: userActor(adminUserId), ...args });
    return null;
  },
});

export const reactivate = mutation({
  args: { clientId: v.id("clients"), userId: v.id("users") },
  handler: async (ctx, args): Promise<null> => {
    const { userId: adminUserId } = await requireClientAdmin(ctx, args.clientId);
    await ctx.runMutation(internal.suspension.reactivate, { actor: userActor(adminUserId), ...args });
    return null;
  },
});
