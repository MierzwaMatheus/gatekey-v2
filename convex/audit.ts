import { v, type ObjectType } from "convex/values";
import type { Id } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import {
  internalMutation,
  internalQuery,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { paginationOptsValidator } from "convex/server";
import { AUDIT_PURGE_BATCH, AUDIT_RETENTION_DEFAULT_DAYS, DAY_MS } from "./lib/auditRetention";
import { labelAuditEntries } from "./lib/auditLabels";
import { fail } from "./lib/errors";
import { actor as actorValidator, type Actor } from "./lib/validators";

export type AuditEntry = {
  actor: Actor;
  action: string;
  target: { type: string; id: string };
  tenantId?: Id<"tenants">;
  clientId?: Id<"clients">;
  details?: unknown;
};

export function withAuditOrigin<T extends Record<string, unknown>>(
  details: T,
  origin?: string,
): T & { origin?: string } {
  return origin !== undefined ? { ...details, origin } : details;
}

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

/**
 * Consulta paginada por tenant (painel e MCP), mais recentes primeiro.
 * Filtros opcionais: ação exata, ator, client e intervalo de datas (`from`/`to`, ms, inclusivos).
 */
const searchArgs = {
  tenantId: v.id("tenants"),
  paginationOpts: paginationOptsValidator,
  action: v.optional(v.string()),
  actor: v.optional(actorValidator),
  clientId: v.optional(v.id("clients")),
  from: v.optional(v.number()),
  to: v.optional(v.number()),
};

async function searchEntries(
  ctx: QueryCtx,
  { tenantId, paginationOpts, action, actor, clientId, from, to }: ObjectType<typeof searchArgs>,
) {
  return await ctx.db
    .query("auditLog")
    .withIndex("by_tenant_at", (q) => {
      const base = q.eq("tenantId", tenantId);
      if (from !== undefined && to !== undefined) return base.gte("at", from).lte("at", to);
      if (from !== undefined) return base.gte("at", from);
      if (to !== undefined) return base.lte("at", to);
      return base;
    })
    .order("desc")
    .filter((q) => {
      const conds = [];
      if (action !== undefined) conds.push(q.eq(q.field("action"), action));
      if (clientId !== undefined) conds.push(q.eq(q.field("clientId"), clientId));
      if (actor) {
        conds.push(q.eq(q.field("actor.type"), actor.type));
        if (actor.type === "user") conds.push(q.eq(q.field("actor.userId"), actor.userId));
        if (actor.type === "client") conds.push(q.eq(q.field("actor.clientId"), actor.clientId));
      }
      return conds.length ? q.and(...conds) : true;
    })
    .paginate(paginationOpts);
}

export const search = internalQuery({
  args: searchArgs,
  handler: async (ctx, args) => await searchEntries(ctx, args),
});

/** Como `search`, mas cada evento vem com `labels`: nomes legíveis de pessoas, app e tenant. */
export const searchLabeled = internalQuery({
  args: searchArgs,
  handler: async (ctx, args) => {
    const res = await searchEntries(ctx, args);
    return { ...res, page: await labelAuditEntries(ctx, res.page) };
  },
});

async function readRetentionDays(ctx: Pick<QueryCtx, "db">) {
  const row = await ctx.db.query("auditSettings").first();
  return row?.retentionDays ?? AUDIT_RETENTION_DEFAULT_DAYS;
}

export const getRetentionDays = internalQuery({
  args: {},
  handler: async (ctx) => await readRetentionDays(ctx),
});

export const setRetentionDays = internalMutation({
  args: { actor: actorValidator, auditOrigin: v.optional(v.string()), days: v.number() },
  handler: async (ctx, { actor, auditOrigin, days }) => {
    if (!Number.isInteger(days) || days < 1) {
      fail(
        "INVALID_RETENTION",
        "A retenção do audit log é um número inteiro de dias, no mínimo 1.",
      );
    }
    const before = await readRetentionDays(ctx);
    const row = await ctx.db.query("auditSettings").first();
    if (row) await ctx.db.patch(row._id, { retentionDays: days });
    else await ctx.db.insert("auditSettings", { retentionDays: days });
    await recordAudit(ctx, {
      actor,
      action: "audit.retention_changed",
      target: { type: "audit", id: "retention" },
      details: withAuditOrigin({ before, after: days }, auditOrigin),
    });
  },
});

/** Apaga o que passou da retenção, em lotes; se o lote encheu, agenda a si mesma. */
export const purgeExpired = internalMutation({
  args: { batchSize: v.optional(v.number()) },
  handler: async (ctx, { batchSize }) => {
    const size = batchSize ?? AUDIT_PURGE_BATCH;
    const cutoff = Date.now() - (await readRetentionDays(ctx)) * DAY_MS;
    const rows = await ctx.db
      .query("auditLog")
      .withIndex("by_at", (q) => q.lt("at", cutoff))
      .take(size);
    for (const row of rows) await ctx.db.delete(row._id);
    if (rows.length === size) {
      await ctx.scheduler.runAfter(0, internal.audit.purgeExpired, { batchSize });
    }
    return rows.length;
  },
});
