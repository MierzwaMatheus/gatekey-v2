import { v } from "convex/values";
import { internalMutation, internalQuery } from "./_generated/server";
import { recordAudit, withAuditOrigin } from "./audit";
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
    auditOrigin: v.optional(v.string()),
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
      details: withAuditOrigin({ slug: args.slug }, args.auditOrigin),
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

export const setMemberRole = internalMutation({
  args: {
    actor,
    auditOrigin: v.optional(v.string()),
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
    if (existing) {
      if (existing.role === args.role) return existing._id;
      await ctx.db.patch("tenantMembers", existing._id, { role: args.role });
      await recordAudit(ctx, {
        actor: args.actor,
        action: "tenant.member_role_updated",
        target: { type: "user", id: args.userId },
        tenantId: args.tenantId,
        details: withAuditOrigin({ from: existing.role, to: args.role }, args.auditOrigin),
      });
      return existing._id;
    }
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
      details: withAuditOrigin({ role: args.role }, args.auditOrigin),
    });
    return id;
  },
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

export const list = internalQuery({
  args: {},
  handler: async (ctx) => await ctx.db.query("tenants").take(500),
});

export const listAdministeredByUser = internalQuery({
  args: { userId: v.id("users") },
  handler: async (ctx, { userId }) => {
    const isSuper =
      (await ctx.db
        .query("superAdmins")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .unique()) !== null;
    if (isSuper) {
      return await ctx.db.query("tenants").take(500);
    }
    const memberships = await ctx.db
      .query("tenantMembers")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();
    const adminIds = memberships.filter((m) => m.role === "admin").map((m) => m.tenantId);
    const docs = await Promise.all(adminIds.map((id) => ctx.db.get("tenants", id)));
    return docs.filter((d): d is NonNullable<typeof d> => d !== null);
  },
});

export const update = internalMutation({
  args: {
    actor,
    tenantId: v.id("tenants"),
    name: v.optional(v.string()),
    branding: v.optional(branding),
    mfaPolicy: v.optional(mfaPolicy),
    sessionDefaults: v.optional(sessionConfigPatch),
    auditOrigin: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db.get("tenants", args.tenantId);
    if (!existing) fail("NOT_FOUND", "Tenant não existe.");
    const patch: Partial<typeof existing> = {};
    if (args.name !== undefined) patch.name = args.name;
    if (args.branding !== undefined) patch.branding = args.branding;
    if (args.mfaPolicy !== undefined) patch.mfaPolicy = args.mfaPolicy;
    if (args.sessionDefaults !== undefined) {
      patch.sessionDefaults = resolveSession(existing.sessionDefaults, args.sessionDefaults);
    }
    await ctx.db.patch("tenants", args.tenantId, patch);
    await recordAudit(ctx, {
      actor: args.actor,
      action: "tenant.updated",
      target: { type: "tenant", id: args.tenantId },
      tenantId: args.tenantId,
      details: withAuditOrigin(
        {
          ...(args.name !== undefined ? { name: args.name } : {}),
          ...(args.mfaPolicy !== undefined ? { mfaPolicy: args.mfaPolicy } : {}),
          ...(args.branding !== undefined ? { brandingUpdated: true } : {}),
        },
        args.auditOrigin,
      ),
    });
    return args.tenantId;
  },
});
