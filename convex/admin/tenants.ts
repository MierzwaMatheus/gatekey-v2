import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { mutation, query } from "../_generated/server";
import { branding, mfaPolicy, sessionConfigPatch } from "../lib/validators";
import { listManagedAppsForUser } from "../delegatedUsers";
import {
  isGoogleSession,
  isSuperAdminUser,
  requireSuperAdmin,
  requireTenantAdmin,
  requireVerifiedUser,
  userActor,
} from "./auth";

export const me = query({
  args: {},
  handler: async (
    ctx,
  ): Promise<{ userId: Id<"users">; isSuperAdmin: boolean; strongLoginRequired: boolean }> => {
    const userId = await requireVerifiedUser(ctx);
    const isSuperAdmin = await isSuperAdminUser(ctx, userId);
    if (!(await isGoogleSession(ctx))) {
      return { userId, isSuperAdmin, strongLoginRequired: false };
    }
    // Sessão do Google (#28): esconde a administração e avisa quem de fato tem papel de admin.
    const administered: Doc<"tenants">[] = await ctx.runQuery(
      internal.tenants.listAdministeredByUser,
      { userId },
    );
    const managed = await listManagedAppsForUser(ctx, userId);
    const holdsAdminRole = isSuperAdmin || administered.length > 0 || managed.length > 0;
    return { userId, isSuperAdmin: false, strongLoginRequired: holdsAdminRole };
  },
});

export const list = query({
  args: {},
  handler: async (ctx): Promise<Doc<"tenants">[]> => {
    const userId = await requireVerifiedUser(ctx);
    if (await isGoogleSession(ctx)) return [];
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
