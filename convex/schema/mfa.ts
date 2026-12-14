import { defineTable } from "convex/server";
import { v } from "convex/values";

export const mfaTables = {
  /**
   * TOTP do usuário (um por usuário). `pending` = cadastro iniciado, ainda sem
   * confirmar com um código; `active` = em uso. O segredo fica cifrado (AES-GCM,
   * `GATEKEY_MFA_ENCRYPTION_KEY`, AAD = userId).
   */
  mfaTotp: defineTable({
    userId: v.id("users"),
    status: v.union(v.literal("pending"), v.literal("active")),
    secret: v.object({ iv: v.string(), ciphertext: v.string() }),
    createdAt: v.number(),
    /** Só no `pending`: depois disso o cadastro tem de recomeçar. */
    expiresAt: v.optional(v.number()),
    activatedAt: v.optional(v.number()),
    /** Último passo de 30 s aceito: código de passo igual ou anterior é replay. */
    lastUsedStep: v.optional(v.number()),
    /** Falhas seguidas de código (zera no acerto); alimenta o audit de falhas repetidas. */
    failedAttempts: v.number(),
    /** Bloqueios seguidos sem acerto (dobra o prazo); zera no acerto ou no desbloqueio. */
    lockouts: v.optional(v.number()),
    /** Até quando o desafio está bloqueado por excesso de erros. */
    lockedUntil: v.optional(v.number()),
  }).index("by_user", ["userId"]),

  /** Backup codes de uso único, só o hash. Regenerar apaga os antigos. */
  mfaBackupCodes: defineTable({
    userId: v.id("users"),
    codeHash: v.string(),
    createdAt: v.number(),
    usedAt: v.optional(v.number()),
  })
    .index("by_user", ["userId"])
    .index("by_user_hash", ["userId", "codeHash"]),
};
