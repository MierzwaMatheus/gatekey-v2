import { v } from "convex/values";
import { sendAdminPasswordReset } from "../lib/passwordReset";
import { internal } from "../_generated/api";
import { action, internalQuery, mutation, query } from "../_generated/server";
import type { Id } from "../_generated/dataModel";
import { grantInput } from "../lib/grantInput";
import { fail } from "../lib/errors";
import { clearMfaLock } from "../lib/mfaLockout";
import { getPrimaryEmail } from "../lib/userEmails";
import {
  assertUserInTenant,
  inviteAccessOverview,
  listInviteRows,
  listTenantUsers,
  userAccessOverview,
} from "../tenantUsers";
import { assertPermanentSession } from "../authSession";
import { assertCanGrantProfiles, requireClientAdmin, requireTenantAdmin, userActor } from "./auth";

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
    await assertCanGrantProfiles(
      ctx,
      args.clientId,
      args.grants.map((g) => g.profile),
    );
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
    await ctx.runMutation(internal.suspension.reactivate, {
      actor: userActor(adminUserId),
      ...args,
    });
    return null;
  },
});

// ---- Convidados (#26) --------------------------------------------------------

/** Convida pelo e-mail. A pessoa aparece como convidada e os acessos se configuram antes do aceite. */
export const invite = action({
  args: { tenantId: v.id("tenants"), email: v.string(), name: v.optional(v.string()) },
  handler: async (
    ctx,
    args,
  ): Promise<{ inviteId: Id<"tenantInvites">; link: string; emailSent: boolean }> => {
    const { userId } = await ctx.runQuery(internal.admin.auth.assertTenantAdmin, {
      tenantId: args.tenantId,
    });
    const { inviteId, link, emailSent } = await ctx.runAction(internal.tenantInvites.send, {
      actor: userActor(userId),
      invitedBy: userId,
      ...args,
    });
    return { inviteId, link, emailSent };
  },
});

export const listInvites = query({
  args: { tenantId: v.id("tenants") },
  handler: async (ctx, { tenantId }) => {
    await requireTenantAdmin(ctx, tenantId);
    return await listInviteRows(ctx, tenantId);
  },
});

export const inviteOverview = query({
  args: { inviteId: v.id("tenantInvites") },
  handler: async (ctx, { inviteId }) => {
    const view = await inviteAccessOverview(ctx, inviteId);
    await requireTenantAdmin(ctx, view.invite.tenantId);
    return view;
  },
});

export const setInviteAppAccess = mutation({
  args: {
    inviteId: v.id("tenantInvites"),
    clientId: v.id("clients"),
    grants: v.array(v.object(grantInput)),
  },
  handler: async (ctx, args): Promise<null> => {
    const { userId } = await requireClientAdmin(ctx, args.clientId);
    await assertCanGrantProfiles(
      ctx,
      args.clientId,
      args.grants.map((g) => g.profile),
    );
    await ctx.runMutation(internal.tenantInvites.setPendingAccess, {
      actor: userActor(userId),
      ...args,
    });
    return null;
  },
});

export const revokeInvite = mutation({
  args: { inviteId: v.id("tenantInvites") },
  handler: async (ctx, { inviteId }): Promise<null> => {
    const invite = await ctx.db.get("tenantInvites", inviteId);
    if (!invite) return null;
    const { userId } = await requireTenantAdmin(ctx, invite.tenantId);
    await ctx.runMutation(internal.tenantInvites.revoke, { actor: userActor(userId), inviteId });
    return null;
  },
});

export const emailOfTenantUser = internalQuery({
  args: { tenantId: v.id("tenants"), userId: v.id("users") },
  handler: async (ctx, { tenantId, userId }) => {
    await requireTenantAdmin(ctx, tenantId);
    await assertUserInTenant(ctx, tenantId, userId);
    return await getPrimaryEmail(ctx, userId);
  },
});

/** Manda para a pessoa o e-mail de redefinir senha (o admin nunca vê nem define a senha). */
export const sendPasswordReset = action({
  args: { tenantId: v.id("tenants"), userId: v.id("users") },
  handler: async (ctx, args): Promise<{ sent: boolean }> => {
    const email = await ctx.runQuery(internal.admin.users.emailOfTenantUser, args);
    if (!email) return { sent: false };
    return { sent: await sendAdminPasswordReset(ctx, email) };
  },
});

/** Tira o bloqueio do MFA da pessoa (excesso de códigos errados). Devolve se havia bloqueio. */
export const unlockMfa = mutation({
  args: { tenantId: v.id("tenants"), userId: v.id("users") },
  handler: async (ctx, { tenantId, userId }): Promise<{ unlocked: boolean }> => {
    const { userId: adminUserId } = await requireTenantAdmin(ctx, tenantId);
    await assertUserInTenant(ctx, tenantId, userId);
    const unlocked = await clearMfaLock(ctx, userId, {
      actor: userActor(adminUserId),
      reason: "admin",
    });
    return { unlocked };
  },
});

/** Promove ou rebaixa o papel da pessoa no tenant (admin do tenant ou membro comum). */
export const setTenantRole = mutation({
  args: {
    tenantId: v.id("tenants"),
    userId: v.id("users"),
    role: v.union(v.literal("admin"), v.literal("member")),
  },
  handler: async (ctx, args): Promise<null> => {
    const { userId: adminUserId, isSuperAdmin } = await requireTenantAdmin(ctx, args.tenantId);
    if (args.role === "admin") await assertPermanentSession(ctx);
    await assertUserInTenant(ctx, args.tenantId, args.userId);
    if (!isSuperAdmin && adminUserId === args.userId && args.role !== "admin") {
      fail("FORBIDDEN", "Você não pode remover seu próprio acesso de admin do tenant.");
    }
    await ctx.runMutation(internal.tenants.setMemberRole, {
      actor: userActor(adminUserId),
      ...args,
    });
    return null;
  },
});
