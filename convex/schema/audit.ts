import { defineTable } from "convex/server";
import { v } from "convex/values";
import { actor } from "../lib/validators";

export const auditTables = {
  auditLog: defineTable({
    actor,
    /** Verbo no formato `<objeto>.<evento>`, ex.: `grant.created`. */
    action: v.string(),
    /** Alvo da ação; `id` é string para aceitar ids de qualquer tabela. */
    target: v.object({ type: v.string(), id: v.string() }),
    tenantId: v.optional(v.id("tenants")),
    clientId: v.optional(v.id("clients")),
    at: v.number(),
    details: v.optional(v.any()),
  })
    .index("by_at", ["at"])
    .index("by_tenant_at", ["tenantId", "at"])
    .index("by_client_at", ["clientId", "at"])
    .index("by_target_at", ["target.type", "target.id", "at"]),
  /** Linha única com a política de retenção (global); sem linha vale o padrão. */
  auditSettings: defineTable({ retentionDays: v.number() }),
};
