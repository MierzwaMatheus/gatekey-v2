import { defineTable } from "convex/server";
import { v } from "convex/values";
import { branding, mfaPolicy, sessionConfig } from "../lib/validators";

export const tenantsTables = {
  tenants: defineTable({
    /** Vai no issuer: /t/<slug>. Único. */
    slug: v.string(),
    name: v.string(),
    branding: v.optional(branding),
    mfaPolicy,
    /** Padrões de sessão do tenant; clients podem sobrescrever a parte de tokens. */
    sessionDefaults: sessionConfig,
  }).index("by_slug", ["slug"]),

  /** Quem administra (ou pertence a) um tenant. Admin delegado completo é fase 3. */
  tenantMembers: defineTable({
    tenantId: v.id("tenants"),
    userId: v.id("users"),
    role: v.union(v.literal("admin"), v.literal("member")),
  })
    .index("by_tenant_user", ["tenantId", "userId"])
    .index("by_user", ["userId"]),

  /** Root da plataforma: vê e mexe em todos os tenants. MFA sempre obrigatório (#5). */
  superAdmins: defineTable({
    userId: v.id("users"),
  }).index("by_user", ["userId"]),
};
