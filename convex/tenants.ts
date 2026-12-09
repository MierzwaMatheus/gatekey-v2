import { v } from "convex/values";
import { internalMutation, internalQuery } from "./_generated/server";
import { recordAudit } from "./audit";
import { fail } from "./lib/errors";
import { DEFAULT_SESSION, resolveSession } from "./lib/session";
import { actor, branding, mfaPolicy, sessionConfigPatch } from "./lib/validators";

const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

export const create = internalMutation({
  args: {
    actor,
    slug: v.string(),
    name: v.string(),
    branding: v.optional(branding),
    mfaPolicy: v.optional(mfaPolicy),
    sessionDefaults: v.optional(sessionConfigPatch),
  },
  handler: async (ctx, args) => {
    if (!SLUG.test(args.slug)) {
      fail("INVALID_SLUG", "Slug: minúsculas, dígitos e hífen, até 63 caracteres.");
    }
    const existing = await ctx.db
      .query("tenants")
      .withIndex("by_slug", (q) => q.eq("slug", args.slug))
      .unique();
    if (existing) fail("SLUG_TAKEN", `Já existe tenant com o slug "${args.slug}".`);

    const tenantId = await ctx.db.insert("tenants", {
      slug: args.slug,
      name: args.name,
      branding: args.branding,
      mfaPolicy: args.mfaPolicy ?? "optional",
      sessionDefaults: resolveSession(DEFAULT_SESSION, args.sessionDefaults),
    });
    await recordAudit(ctx, {
      actor: args.actor,
      action: "tenant.created",
      target: { type: "tenant", id: tenantId },
      tenantId,
      details: { slug: args.slug },
    });
    return tenantId;
  },
});

export const getBySlug = internalQuery({
  args: { slug: v.string() },
  handler: async (ctx, { slug }) =>
    await ctx.db
      .query("tenants")
      .withIndex("by_slug", (q) => q.eq("slug", slug))
      .unique(),
});

export const addMember = internalMutation({
  args: {
    actor,
    tenantId: v.id("tenants"),
    userId: v.id("users"),
    role: v.union(v.literal("admin"), v.literal("member")),
  },
  handler: async (ctx, args) => {
    if (!(await ctx.db.get("tenants", args.tenantId))) fail("NOT_FOUND", "Tenant não existe.");
    const existing = await ctx.db
      .query("tenantMembers")
      .withIndex("by_tenant_user", (q) => q.eq("tenantId", args.tenantId).eq("userId", args.userId))
      .unique();
    if (existing) fail("ALREADY_MEMBER", "O usuário já é membro deste tenant.");
    const id = await ctx.db.insert("tenantMembers", {
      tenantId: args.tenantId,
      userId: args.userId,
      role: args.role,
    });
    await recordAudit(ctx, {
      actor: args.actor,
      action: "tenant.member_added",
      target: { type: "user", id: args.userId },
      tenantId: args.tenantId,
      details: { role: args.role },
    });
    return id;
  },
});

export const getMembership = internalQuery({
  args: { tenantId: v.id("tenants"), userId: v.id("users") },
  handler: async (ctx, { tenantId, userId }) =>
    await ctx.db
      .query("tenantMembers")
      .withIndex("by_tenant_user", (q) => q.eq("tenantId", tenantId).eq("userId", userId))
      .unique(),
});

export const addSuperAdmin = internalMutation({
  args: { actor, userId: v.id("users") },
  handler: async (ctx, { actor, userId }) => {
    const existing = await ctx.db
      .query("superAdmins")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .unique();
    if (existing) return existing._id;
    const id = await ctx.db.insert("superAdmins", { userId });
    await recordAudit(ctx, {
      actor,
      action: "superadmin.added",
      target: { type: "user", id: userId },
    });
    return id;
  },
});

export const isSuperAdmin = internalQuery({
  args: { userId: v.id("users") },
  handler: async (ctx, { userId }) =>
    (await ctx.db
      .query("superAdmins")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .unique()) !== null,
});
