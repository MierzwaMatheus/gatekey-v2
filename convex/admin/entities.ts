import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { mutation, query } from "../_generated/server";
import { requireTenantAdmin, userActor } from "./auth";

export const listTypes = query({
  args: { tenantId: v.id("tenants") },
  handler: async (ctx, { tenantId }): Promise<Doc<"entityTypes">[]> => {
    await requireTenantAdmin(ctx, tenantId);
    return await ctx.runQuery(internal.entities.listTypes, { tenantId });
  },
});

export const createType = mutation({
  args: {
    tenantId: v.id("tenants"),
    key: v.string(),
    name: v.string(),
  },
  handler: async (ctx, args): Promise<Id<"entityTypes">> => {
    const { userId } = await requireTenantAdmin(ctx, args.tenantId);
    return await ctx.runMutation(internal.entities.createType, {
      actor: userActor(userId),
      ...args,
    });
  },
});

export const listByType = query({
  args: { tenantId: v.id("tenants"), type: v.string() },
  handler: async (ctx, { tenantId, type }): Promise<Doc<"entities">[]> => {
    await requireTenantAdmin(ctx, tenantId);
    return await ctx.runQuery(internal.entities.listByType, { tenantId, type });
  },
});

export const listAll = query({
  args: { tenantId: v.id("tenants") },
  handler: async (ctx, { tenantId }): Promise<Doc<"entities">[]> => {
    await requireTenantAdmin(ctx, tenantId);
    return await ctx.runQuery(internal.entities.listAll, { tenantId });
  },
});

export const create = mutation({
  args: {
    tenantId: v.id("tenants"),
    type: v.string(),
    name: v.string(),
    parentId: v.optional(v.id("entities")),
    externalId: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<Id<"entities">> => {
    const { userId } = await requireTenantAdmin(ctx, args.tenantId);
    return await ctx.runMutation(internal.entities.create, {
      actor: userActor(userId),
      ...args,
    });
  },
});

export const update = mutation({
  args: {
    tenantId: v.id("tenants"),
    entityId: v.id("entities"),
    name: v.optional(v.string()),
    parentId: v.optional(v.union(v.id("entities"), v.null())),
    externalId: v.optional(v.union(v.string(), v.null())),
  },
  handler: async (ctx, args): Promise<Id<"entities">> => {
    const { userId } = await requireTenantAdmin(ctx, args.tenantId);
    return await ctx.runMutation(internal.entities.update, {
      actor: userActor(userId),
      ...args,
    });
  },
});

export const remove = mutation({
  args: {
    tenantId: v.id("tenants"),
    entityId: v.id("entities"),
  },
  handler: async (ctx, args): Promise<Id<"entities">> => {
    const { userId } = await requireTenantAdmin(ctx, args.tenantId);
    return await ctx.runMutation(internal.entities.remove, {
      actor: userActor(userId),
      ...args,
    });
  },
});
