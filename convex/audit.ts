import { v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import { internalMutation, internalQuery, type MutationCtx } from "./_generated/server";
import { actor as actorValidator, type Actor } from "./lib/validators";

export type AuditEntry = {
  actor: Actor;
  action: string;
  target: { type: string; id: string };
  tenantId?: Id<"tenants">;
  clientId?: Id<"clients">;
  details?: unknown;
};

/** Grava no audit log dentro da mesma transação da ação. */
export async function recordAudit(ctx: MutationCtx, entry: AuditEntry) {
  return await ctx.db.insert("auditLog", { ...entry, at: Date.now() });
}

export const record = internalMutation({
  args: {
    actor: actorValidator,
    action: v.string(),
    target: v.object({ type: v.string(), id: v.string() }),
    tenantId: v.optional(v.id("tenants")),
    clientId: v.optional(v.id("clients")),
    details: v.optional(v.any()),
  },
  handler: async (ctx, args) => await recordAudit(ctx, args),
});

/** Mais recentes primeiro. */
export const listByTenant = internalQuery({
  args: { tenantId: v.id("tenants"), limit: v.optional(v.number()) },
  handler: async (ctx, { tenantId, limit }) =>
    await ctx.db
      .query("auditLog")
      .withIndex("by_tenant_at", (q) => q.eq("tenantId", tenantId))
      .order("desc")
      .take(limit ?? 100),
});

export const listByClient = internalQuery({
  args: { clientId: v.id("clients"), limit: v.optional(v.number()) },
  handler: async (ctx, { clientId, limit }) =>
    await ctx.db
      .query("auditLog")
      .withIndex("by_client_at", (q) => q.eq("clientId", clientId))
      .order("desc")
      .take(limit ?? 100),
});
