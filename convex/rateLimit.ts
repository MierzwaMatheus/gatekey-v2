import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { internalMutation, type ActionCtx } from "./_generated/server";
import { recordAudit } from "./audit";
import { ipRateKey } from "./lib/ipKey";
import { RATE_LIMITS, RATE_LIMIT_PURGE_AFTER_MS, type RateLimitName } from "./lib/rateLimitConfig";

export type RateLimitErrorData = {
  code: "RATE_LIMITED";
  message: string;
  name: RateLimitName;
  /** Segundos até a janela liberar (vai no `Retry-After`). */
  retryAfter: number;
};

export class RateLimitError extends ConvexError<RateLimitErrorData> {}

type Scope = { tenantId?: Id<"tenants">; clientId?: Id<"clients"> };

const PURGE_BATCH = 500;

/**
 * Conta uma tentativa. Não lança de propósito: o contador e o audit log do bloqueio
 * precisam ser gravados, e uma mutação que lança desfaz tudo. Quem lança é o
 * `enforceRateLimit`, de fora da transação.
 */
export const consume = internalMutation({
  args: {
    name: v.string(),
    key: v.string(),
    tenantId: v.optional(v.id("tenants")),
    clientId: v.optional(v.id("clients")),
  },
  handler: async (ctx, { name, key, tenantId, clientId }) => {
    const cfg = RATE_LIMITS[name as RateLimitName];
    if (!cfg) throw new Error(`Limite desconhecido: ${name}`);
    const now = Date.now();
    const row = await ctx.db
      .query("rateLimits")
      .withIndex("by_name_key", (q) => q.eq("name", name).eq("key", key))
      .unique();

    if (!row || now >= row.windowStart + cfg.windowMs) {
      const fresh = { name, key, windowStart: now, count: 1, blockLogged: false };
      if (row) await ctx.db.replace(row._id, fresh);
      else await ctx.db.insert("rateLimits", fresh);
      return { ok: true as const };
    }
    if (row.count < cfg.limit) {
      await ctx.db.patch(row._id, { count: row.count + 1 });
      return { ok: true as const };
    }

    const retryAfter = Math.ceil((row.windowStart + cfg.windowMs - now) / 1000);
    if (!row.blockLogged) {
      await ctx.db.patch(row._id, { blockLogged: true });
      // Nunca senha ou segredo: só o nome do limite, a chave (e-mail, IP ou clientId) e a janela.
      await recordAudit(ctx, {
        actor: { type: "system" },
        action: "rate_limit.blocked",
        target: { type: "rateLimit", id: `${name}:${key}` },
        tenantId,
        clientId,
        details: { name, key, limit: cfg.limit, windowMs: cfg.windowMs, retryAfter },
      });
    }
    return { ok: false as const, retryAfter };
  },
});

/**
 * Chame antes de processar a tentativa (action ou HTTP action). Lança `RateLimitError`
 * com `retryAfter` quando passou do limite. `key`: e-mail (minúsculo), IP ou clientId.
 */
export async function enforceRateLimit(
  ctx: Pick<ActionCtx, "runMutation">,
  name: RateLimitName,
  key: string,
  scope: Scope = {},
): Promise<void> {
  // Limites por IP: IPv6 conta pela rede /64.
  const rateKey = name.endsWith(".ip") ? ipRateKey(key) : key;
  const result = await ctx.runMutation(internal.rateLimit.consume, {
    name,
    key: rateKey,
    ...scope,
  });
  if (!result.ok) {
    throw new RateLimitError({
      code: "RATE_LIMITED",
      message: `Muitas tentativas. Tente de novo em ${result.retryAfter}s.`,
      name,
      retryAfter: result.retryAfter,
    });
  }
}

/** Apaga contadores de janelas vencidas há mais de um dia, em lote. */
export const purgeExpired = internalMutation({
  args: {},
  handler: async (ctx) => {
    const cutoff = Date.now() - RATE_LIMIT_PURGE_AFTER_MS;
    const rows = await ctx.db
      .query("rateLimits")
      .withIndex("by_windowStart", (q) => q.lt("windowStart", cutoff))
      .take(PURGE_BATCH);
    for (const row of rows) await ctx.db.delete(row._id);
    if (rows.length === PURGE_BATCH) {
      await ctx.scheduler.runAfter(0, internal.rateLimit.purgeExpired, {});
    }
    return rows.length;
  },
});
