import { paginationOptsValidator, type PaginationResult } from "convex/server";
import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { mutation, query } from "../_generated/server";
import { grantInput } from "../lib/grantInput";
import { fail } from "../lib/errors";
import { assertCanGrantProfiles, requireClientAdmin, requireTenantAdmin, userActor } from "./auth";

export type PendingAccessItem = Doc<"clientAccess"> & { user: { email: string | null } };

export const listPendingByClient = query({
  args: { clientId: v.id("clients"), paginationOpts: paginationOptsValidator },
  handler: async (
    ctx,
    { clientId, paginationOpts },
  ): Promise<PaginationResult<PendingAccessItem>> => {
    await requireClientAdmin(ctx, clientId);
    return await ctx.runQuery(internal.access.listPendingByClient, {
      clientId,
      paginationOpts,
    });
  },
});

export const approve = mutation({
  args: {
    accessId: v.id("clientAccess"),
    ...grantInput,
  },
  handler: async (ctx, args): Promise<Id<"grants">> => {
    const row = await ctx.db.get("clientAccess", args.accessId);
    if (!row) fail("NOT_FOUND", "Solicitação de acesso não existe.");
    const { userId } = await requireTenantAdmin(ctx, row.tenantId);
    await assertCanGrantProfiles(ctx, row.clientId, [args.profile]);
    return await ctx.runMutation(internal.access.approve, {
      actor: userActor(userId),
      ...args,
    });
  },
});

export const reject = mutation({
  args: {
    accessId: v.id("clientAccess"),
    reason: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<void> => {
    const row = await ctx.db.get("clientAccess", args.accessId);
    if (!row) fail("NOT_FOUND", "Solicitação de acesso não existe.");
    const { userId } = await requireTenantAdmin(ctx, row.tenantId);
    await ctx.runMutation(internal.access.reject, {
      actor: userActor(userId),
      ...args,
    });
  },
});
