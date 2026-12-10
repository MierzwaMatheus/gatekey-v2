// Leitura e escrita do chaveiro. Nada aqui faz criptografia: queries e mutations
// só movem metadados, JWK público e a cifra da parte privada.
import { v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import {
  internalMutation,
  internalQuery,
  type MutationCtx,
  type QueryCtx,
} from "../_generated/server";
import { encryptedPrivateKey, publicJwk, signingAlg, signingKeyStatus } from "../schema/keys";
import { planLifecycle, type LifecyclePlan } from "./policy";

const PUBLISHED = ["active", "pending", "overlap"] as const;
const VERIFIABLE = ["active", "overlap"] as const;

const needValidator = v.union(
  v.null(),
  v.object({ kind: v.literal("active") }),
  v.object({ kind: v.literal("pending"), activatesAt: v.number() }),
);

async function byStatus(
  ctx: { db: QueryCtx["db"] },
  statuses: readonly Doc<"signingKeys">["status"][],
) {
  const groups = await Promise.all(
    statuses.map((status) =>
      ctx.db
        .query("signingKeys")
        .withIndex("by_status", (q) => q.eq("status", status))
        .collect(),
    ),
  );
  return groups.flat();
}

/** JWKS público: pendentes, ativa e em sobreposição. Nunca a aposentada. */
export const jwks = internalQuery({
  args: {},
  returns: v.object({ keys: v.array(publicJwk) }),
  handler: async (ctx) => {
    const keys = await byStatus(ctx, PUBLISHED);
    return { keys: keys.map((k) => k.publicJwk) };
  },
});

/** Metadados de todas as chaves, sem a parte privada (para painel/MCP). */
export const listKeys = internalQuery({
  args: {},
  returns: v.array(
    v.object({
      kid: v.string(),
      alg: signingAlg,
      status: signingKeyStatus,
      createdAt: v.number(),
      activatesAt: v.number(),
      activatedAt: v.optional(v.number()),
      supersededAt: v.optional(v.number()),
      retiresAt: v.optional(v.number()),
      retiredAt: v.optional(v.number()),
    }),
  ),
  handler: async (ctx) => {
    const keys = await ctx.db.query("signingKeys").order("desc").take(100);
    return keys.map((k) => ({
      kid: k.kid,
      alg: k.alg,
      status: k.status,
      createdAt: k.createdAt,
      activatesAt: k.activatesAt,
      activatedAt: k.activatedAt,
      supersededAt: k.supersededAt,
      retiresAt: k.retiresAt,
      retiredAt: k.retiredAt,
    }));
  },
});

/** Chave que assina agora, com a parte privada ainda cifrada. */
export const signingKey = internalQuery({
  args: {},
  returns: v.union(v.null(), v.object({ kid: v.string(), alg: signingAlg, encryptedPrivateKey })),
  handler: async (ctx) => {
    const actives = await byStatus(ctx, ["active"]);
    const current = actives.sort((a, b) => (b.activatedAt ?? 0) - (a.activatedAt ?? 0))[0];
    if (!current?.encryptedPrivateKey) return null;
    return {
      kid: current.kid,
      alg: current.alg,
      encryptedPrivateKey: current.encryptedPrivateKey,
    };
  },
});

/** Chaves públicas aceitas na verificação: ativa e em sobreposição. */
export async function loadVerificationKeys(ctx: { db: QueryCtx["db"] }) {
  const keys = await byStatus(ctx, VERIFIABLE);
  return keys.map((k) => k.publicJwk);
}

export const verificationKeys = internalQuery({
  args: {},
  returns: v.array(publicJwk),
  handler: async (ctx) => await loadVerificationKeys(ctx),
});

/** Aplica as transições devidas agora e devolve o plano já aplicado. */
async function applyLifecycle(
  ctx: MutationCtx,
  now: number,
): Promise<LifecyclePlan<Doc<"signingKeys">["_id"]>> {
  const keys = await byStatus(ctx, PUBLISHED);
  const plan = planLifecycle(
    keys.map((k) => ({
      id: k._id,
      status: k.status,
      activatesAt: k.activatesAt,
      activatedAt: k.activatedAt,
      retiresAt: k.retiresAt,
    })),
    now,
  );
  for (const { id, retiresAt } of plan.demote) {
    await ctx.db.patch(id, { status: "overlap", supersededAt: now, retiresAt });
  }
  for (const id of plan.promote) {
    await ctx.db.patch(id, { status: "active", activatedAt: now });
  }
  for (const id of plan.retire) {
    await ctx.db.patch(id, {
      status: "retired",
      retiredAt: now,
      encryptedPrivateKey: undefined,
    });
  }
  return plan;
}

/** Avança o ciclo de vida e diz se falta gerar uma chave. */
export const advance = internalMutation({
  args: {},
  returns: needValidator,
  handler: async (ctx) => {
    const plan = await applyLifecycle(ctx, Date.now());
    return plan.need;
  },
});

/**
 * Grava uma chave recém-gerada, se ela ainda for necessária. Rechecado dentro
 * da transação: duas actions concorrentes não criam duas ativas.
 */
export const insertKey = internalMutation({
  args: {
    kid: v.string(),
    alg: signingAlg,
    publicJwk,
    encryptedPrivateKey,
  },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    const now = Date.now();
    const { need } = await applyLifecycle(ctx, now);
    if (!need) return false;
    await ctx.db.insert("signingKeys", {
      ...args,
      createdAt: now,
      ...(need.kind === "active"
        ? { status: "active", activatesAt: now, activatedAt: now }
        : { status: "pending", activatesAt: need.activatesAt }),
    });
    return true;
  },
});
