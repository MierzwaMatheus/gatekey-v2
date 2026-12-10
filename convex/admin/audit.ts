import { paginationOptsValidator, type PaginationResult } from "convex/server";
import { v } from "convex/values";
import { internal } from "../_generated/api";
import { mutation, query } from "../_generated/server";
import type { AuditEntryLabeled } from "../lib/auditLabels";
import { actor as actorValidator } from "../lib/validators";
import { requireSuperAdmin, requireTenantAdmin, userActor } from "./auth";

export const search = query({
  args: {
    tenantId: v.id("tenants"),
    paginationOpts: paginationOptsValidator,
    action: v.optional(v.string()),
    actor: v.optional(actorValidator),
    clientId: v.optional(v.id("clients")),
    from: v.optional(v.number()),
    to: v.optional(v.number()),
  },
  handler: async (ctx, args): Promise<PaginationResult<AuditEntryLabeled>> => {
    await requireTenantAdmin(ctx, args.tenantId);
    return await ctx.runQuery(internal.audit.searchLabeled, args);
  },
});

export const getRetentionDays = query({
  args: {},
  handler: async (ctx): Promise<number> => {
    await requireSuperAdmin(ctx);
    return await ctx.runQuery(internal.audit.getRetentionDays, {});
  },
});

export const setRetentionDays = mutation({
  args: { days: v.number() },
  handler: async (ctx, { days }): Promise<void> => {
    const userId = await requireSuperAdmin(ctx);
    await ctx.runMutation(internal.audit.setRetentionDays, {
      actor: userActor(userId),
      days,
    });
  },
});
