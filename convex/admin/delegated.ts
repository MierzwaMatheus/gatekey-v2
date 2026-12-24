import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { action, mutation, query } from "../_generated/server";
import {
  listManagedAppsForUser,
  listScopedEntities as loadScopedEntities,
  listScopedInvites,
  listScopedUsers,
  runInviteOrGrantScoped,
  scopedInvitesPage,
  scopedUsersPage,
  setScopedInviteAccess,
  setScopedUserAccess,
} from "../delegatedUsers";
import { grantInput } from "../lib/grantInput";
import {
  assertCanGrantProfiles,
  isGoogleSession,
  requireStrongUser,
  requireVerifiedUser,
} from "./auth";

export const myManagedApps = query({
  args: {},
  handler: async (ctx) => {
    const userId = await requireVerifiedUser(ctx);
    // Sessão do Google não gere usuários (#28); o aviso vem de `admin.tenants.me`.
    if (await isGoogleSession(ctx)) return [];
    return await listManagedAppsForUser(ctx, userId);
  },
});

const pageArgs = {
  clientId: v.id("clients"),
  cursor: v.optional(v.string()),
  limit: v.optional(v.number()),
};

/** Pessoas do gestor, uma página por vez (é o que a tela usa). */
export const listUsersPage = query({
  args: pageArgs,
  handler: async (ctx, { clientId, ...page }) => {
    const userId = await requireStrongUser(ctx);
    return await scopedUsersPage(ctx, userId, clientId, page);
  },
});

/** Convites do gestor, uma página por vez. */
export const listInvitesPage = query({
  args: pageArgs,
  handler: async (ctx, { clientId, ...page }) => {
    const userId = await requireStrongUser(ctx);
    return await scopedInvitesPage(ctx, userId, clientId, page);
  },
});

/** Lista inteira numa consulta só: fica para telas antigas ainda abertas. */
export const listUsers = query({
  args: { clientId: v.id("clients") },
  handler: async (ctx, { clientId }) => {
    const userId = await requireStrongUser(ctx);
    return await listScopedUsers(ctx, userId, clientId);
  },
});

export const listInvites = query({
  args: { clientId: v.id("clients") },
  handler: async (ctx, { clientId }) => {
    const userId = await requireStrongUser(ctx);
    return await listScopedInvites(ctx, userId, clientId);
  },
});

export const listScopedEntities = query({
  args: { clientId: v.id("clients") },
  handler: async (ctx, { clientId }) => {
    const userId = await requireStrongUser(ctx);
    return await loadScopedEntities(ctx, userId, clientId);
  },
});

export const setUserAccess = mutation({
  args: {
    clientId: v.id("clients"),
    userId: v.id("users"),
    grants: v.array(v.object(grantInput)),
  },
  handler: async (ctx, args): Promise<number> => {
    const actorUserId = await requireStrongUser(ctx);
    await assertCanGrantProfiles(
      ctx,
      args.clientId,
      args.grants.map((g) => g.profile),
    );
    return await setScopedUserAccess(ctx, { actorUserId, ...args });
  },
});

export const setInviteAccess = mutation({
  args: {
    inviteId: v.id("tenantInvites"),
    clientId: v.id("clients"),
    grants: v.array(v.object(grantInput)),
  },
  handler: async (ctx, args): Promise<null> => {
    const actorUserId = await requireStrongUser(ctx);
    await assertCanGrantProfiles(
      ctx,
      args.clientId,
      args.grants.map((g) => g.profile),
    );
    return await setScopedInviteAccess(ctx, { actorUserId, ...args });
  },
});

export const inviteOrGrant = action({
  args: {
    clientId: v.id("clients"),
    email: v.string(),
    name: v.optional(v.string()),
    grants: v.array(v.object(grantInput)),
  },
  handler: async (
    ctx,
    args,
  ): Promise<
    | { kind: "granted"; userId: Id<"users"> }
    | { kind: "invited"; inviteId: Id<"tenantInvites">; link: string | null; emailSent: boolean }
  > => {
    const actorUserId = await ctx.runQuery(internal.delegatedUsers.verifyCaller, {});
    await ctx.runQuery(internal.admin.auth.checkCanGrantProfiles, {
      clientId: args.clientId,
      profiles: args.grants.map((g) => g.profile),
    });
    return await runInviteOrGrantScoped(ctx, { actorUserId, ...args });
  },
});
