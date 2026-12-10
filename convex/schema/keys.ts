import { defineTable } from "convex/server";
import { v } from "convex/values";

// Chaveiro global de assinatura (T2). Um único chaveiro para todos os tenants:
// o issuer é por tenant (`/t/<slug>`), as chaves não.

export const signingKeyStatus = v.union(
  v.literal("pending"), // publicada no JWKS, ainda não assina
  v.literal("active"), // assina; uma só por vez
  v.literal("overlap"), // não assina, continua no JWKS até os tokens dela expirarem
  v.literal("retired"), // fora do JWKS; parte privada apagada
);

export const signingAlg = v.union(v.literal("RS256"), v.literal("ES256"));

export const publicJwk = v.object({
  kty: v.string(),
  kid: v.string(),
  alg: v.string(),
  use: v.literal("sig"),
  n: v.optional(v.string()),
  e: v.optional(v.string()),
  crv: v.optional(v.string()),
  x: v.optional(v.string()),
  y: v.optional(v.string()),
});

/** JWK privado cifrado com AES-256-GCM (KEK em GATEKEY_KEY_ENCRYPTION_KEY, AAD = kid). */
export const encryptedPrivateKey = v.object({
  iv: v.string(),
  ciphertext: v.string(),
});

export const keysTables = {
  signingKeys: defineTable({
    kid: v.string(),
    alg: signingAlg,
    publicJwk,
    encryptedPrivateKey: v.optional(encryptedPrivateKey),
    status: signingKeyStatus,
    createdAt: v.number(),
    /** Quando passa (ou passou) a assinar. */
    activatesAt: v.number(),
    activatedAt: v.optional(v.number()),
    /** Quando deixou de assinar (entrou em sobreposição). */
    supersededAt: v.optional(v.number()),
    /** Quando sai do JWKS. */
    retiresAt: v.optional(v.number()),
    retiredAt: v.optional(v.number()),
  })
    .index("by_kid", ["kid"])
    .index("by_status", ["status"]),
};
