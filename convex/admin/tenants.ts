import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { mutation, query } from "../_generated/server";
import { branding, mfaPolicy, sessionConfigPatch } from "../lib/validators";
import {
  isSuperAdminUser,
  requireSuperAdmin,
  requireTenantAdmin,
  requireVerifiedUser,
  userActor,
} from "./auth";

export const me = query({
  args: {},
  handler: async (ctx) => {
    const userId = await requireVerifiedUser(ctx);
    const isSuperAdmin = await isSuperAdminUser(ctx, userId);
    return { userId, isSuperAdmin };
  },
});

export const list = query({
  args: {},
  handler: async (ctx): Promise<Doc<"tenants">[]> => {
    const userId = await requireVerifiedUser(ctx);
    return await ctx.runQuery(internal.tenants.listAdministeredByUser, { userId });
  },
});

export const create = mutation({
  args: {
    slug: v.string(),
    name: v.string(),
    branding: v.optional(branding),
    mfaPolicy: v.optional(mfaPolicy),
    sessionDefaults: v.optional(sessionConfigPatch),
  },
  handler: async (ctx, args): Promise<Id<"tenants">> => {
    const userId = await requireSuperAdmin(ctx);
    return await ctx.runMutation(internal.tenants.create, {
      actor: userActor(userId),
      ...args,
    });
  },
});

export const update = mutation({
  args: {
    tenantId: v.id("tenants"),
    name: v.optional(v.string()),
    branding: v.optional(branding),
    mfaPolicy: v.optional(mfaPolicy),
    sessionDefaults: v.optional(sessionConfigPatch),
  },
  handler: async (ctx, args): Promise<Id<"tenants">> => {
    const { userId } = await requireTenantAdmin(ctx, args.tenantId);
    return await ctx.runMutation(internal.tenants.update, {
      actor: userActor(userId),
      ...args,
    });
  },
});
