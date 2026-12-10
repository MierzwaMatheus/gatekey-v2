// API interna do chaveiro. Actions no runtime padrão do Convex (sem "use node"):
// `jose` usa só WebCrypto, disponível aqui. A criptografia fica em actions porque
// gerar chave, cifrar com IV aleatório e assinar não são deterministas.
//
// Para os endpoints HTTP (T5), prefira chamar `signJwt`/`verifyJwt`/`rotateKeys`
// direto de dentro da HTTP action em vez de `ctx.runAction`.
import { v } from "convex/values";
import { decodeJwt } from "jose";
import { internal } from "../_generated/api";
import { internalAction, type ActionCtx } from "../_generated/server";
import {
  decryptPrivateKey,
  generateSigningKey,
  signWithPrivateKey,
  verifyWithPublicKeys,
  type SignOptions,
  type VerifyOptions,
  type VerifyResult,
} from "./crypto";
import { MAX_TOKEN_LIFETIME_MS } from "./policy";

const MAX_TTL_SECONDS = MAX_TOKEN_LIFETIME_MS / 1000;

const audienceValidator = v.union(v.string(), v.array(v.string()));

/** Avança o ciclo de vida e gera a chave que faltar (bootstrap ou próxima). */
export async function rotateKeys(
  ctx: ActionCtx,
): Promise<{ created: "active" | "pending" | null }> {
  const need = await ctx.runMutation(internal.keyring.store.advance, {});
  if (!need) return { created: null };
  const key = await generateSigningKey();
  const inserted = await ctx.runMutation(internal.keyring.store.insertKey, key);
  return { created: inserted ? need.kind : null };
}

export async function signJwt(
  ctx: ActionCtx,
  options: SignOptions,
): Promise<{ token: string; kid: string; expiresAt: number }> {
  if (
    !Number.isInteger(options.ttlSeconds) ||
    options.ttlSeconds <= 0 ||
    options.ttlSeconds > MAX_TTL_SECONDS
  ) {
    throw new Error(`ttlSeconds inválido: precisa ser inteiro entre 1 e ${MAX_TTL_SECONDS}.`);
  }
  let key = await ctx.runQuery(internal.keyring.store.signingKey, {});
  if (!key) {
    await rotateKeys(ctx);
    key = await ctx.runQuery(internal.keyring.store.signingKey, {});
    if (!key) throw new Error("Chaveiro sem chave ativa para assinar.");
  }
  const privateJwk = await decryptPrivateKey(key.kid, key.encryptedPrivateKey);
  const token = await signWithPrivateKey(privateJwk, key.kid, key.alg, options);
  return { token, kid: key.kid, expiresAt: decodeJwt(token).exp! * 1000 };
}

export async function verifyJwt(
  ctx: ActionCtx,
  token: string,
  options: VerifyOptions,
): Promise<VerifyResult> {
  const keys = await ctx.runQuery(internal.keyring.store.verificationKeys, {});
  return await verifyWithPublicKeys(token, keys, options);
}

/** Cron diário: verifica e rotaciona. */
export const rotate = internalAction({
  args: {},
  returns: v.object({
    created: v.union(v.literal("active"), v.literal("pending"), v.null()),
  }),
  handler: async (ctx) => await rotateKeys(ctx),
});

/** Assina um JWT com a chave ativa; `kid` no header. iss/aud vêm prontos. */
export const sign = internalAction({
  args: {
    payload: v.record(v.string(), v.any()),
    issuer: v.string(),
    audience: audienceValidator,
    subject: v.optional(v.string()),
    ttlSeconds: v.number(),
    typ: v.optional(v.string()),
  },
  returns: v.object({
    token: v.string(),
    kid: v.string(),
    expiresAt: v.number(),
  }),
  handler: async (ctx, args) => await signJwt(ctx, args),
});

/** Verifica um JWT pelo `kid` (aceita ativa e sobreposição). */
export const verify = internalAction({
  args: {
    token: v.string(),
    issuer: v.string(),
    audience: audienceValidator,
    clockToleranceSeconds: v.optional(v.number()),
  },
  returns: v.union(
    v.object({
      valid: v.literal(true),
      kid: v.string(),
      payload: v.record(v.string(), v.any()),
    }),
    v.object({
      valid: v.literal(false),
      reason: v.union(
        v.literal("malformed"),
        v.literal("unknown_kid"),
        v.literal("bad_signature"),
        v.literal("expired"),
        v.literal("claim_invalid"),
        v.literal("invalid"),
      ),
    }),
  ),
  handler: async (ctx, { token, ...options }) => await verifyJwt(ctx, token, options),
});
