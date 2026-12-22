import { paginationOptsValidator, type PaginationResult } from "convex/server";
import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { action, mutation, query } from "../_generated/server";
import { grantInput } from "../lib/grantInput";
import type { PublicInvite } from "../invites";
import { fail } from "../lib/errors";
import { requireClientAdmin, requireTenantAdmin, userActor } from "./auth";

export const listPendingByClient = query({
  args: { clientId: v.id("clients"), paginationOpts: paginationOptsValidator },
  handler: async (ctx, { clientId, paginationOpts }): Promise<PaginationResult<PublicInvite>> => {
    await requireClientAdmin(ctx, clientId);
    return await ctx.runQuery(internal.invites.listPendingByClient, {
      clientId,
      paginationOpts,
    });
  },
});

export const send = action({
  args: {
    clientId: v.id("clients"),
    email: v.string(),
    ...grantInput,
    expiresInSec: v.optional(v.number()),
  },
  handler: async (
    ctx,
    args,
  ): Promise<{ inviteId: Id<"invites">; token: string; emailSent: boolean }> => {
    const { userId } = await ctx.runQuery(internal.admin.auth.assertClientAdmin, {
      clientId: args.clientId,
    });
    await ctx.runQuery(internal.admin.auth.checkCanGrantProfiles, {
      clientId: args.clientId,
      profiles: [args.profile],
    });
    return await ctx.runAction(internal.invites.send, {
      actor: userActor(userId),
      ...args,
      invitedBy: userId,
    });
  },
});

export const revoke = mutation({
  args: { inviteId: v.id("invites") },
  handler: async (ctx, { inviteId }): Promise<void> => {
    const invite = await ctx.db.get("invites", inviteId);
    if (!invite) fail("NOT_FOUND", "Convite não existe.");
    const { userId } = await requireTenantAdmin(ctx, invite.tenantId);
    await ctx.runMutation(internal.invites.revoke, {
      actor: userActor(userId),
      inviteId,
    });
  },
});
