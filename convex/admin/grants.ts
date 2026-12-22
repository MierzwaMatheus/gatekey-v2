import { paginationOptsValidator, type PaginationResult } from "convex/server";
import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { mutation, query } from "../_generated/server";
import { grantInput } from "../lib/grantInput";
import { fail } from "../lib/errors";
import { assertCanGrantProfiles, requireClientAdmin, requireTenantAdmin, userActor } from "./auth";

export type ClientUserGrants = {
  userId: Id<"users">;
  email: string | null;
  grants: Doc<"grants">[];
};

export const listUsersByClient = query({
  args: { clientId: v.id("clients"), paginationOpts: paginationOptsValidator },
  handler: async (
    ctx,
    { clientId, paginationOpts },
  ): Promise<PaginationResult<ClientUserGrants>> => {
    await requireClientAdmin(ctx, clientId);
    return await ctx.runQuery(internal.grants.listUsersByClient, {
      clientId,
      paginationOpts,
    });
  },
});

export const grant = mutation({
  args: {
    clientId: v.id("clients"),
    userId: v.id("users"),
    ...grantInput,
  },
  handler: async (ctx, args): Promise<Id<"grants">> => {
    const { userId: adminUserId } = await requireClientAdmin(ctx, args.clientId);
    await assertCanGrantProfiles(ctx, args.clientId, [args.profile]);
    return await ctx.runMutation(internal.grants.grant, {
      actor: userActor(adminUserId),
      ...args,
    });
  },
});

export const revoke = mutation({
  args: { grantId: v.id("grants") },
  handler: async (ctx, { grantId }): Promise<number> => {
    const existing = await ctx.db.get("grants", grantId);
    if (!existing) fail("NOT_FOUND", "Grant não existe.");
    const { userId } = await requireTenantAdmin(ctx, existing.tenantId);
    return await ctx.runMutation(internal.grants.revoke, {
      actor: userActor(userId),
      grantId,
    });
  },
});
