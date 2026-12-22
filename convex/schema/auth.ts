import { defineTable } from "convex/server";
import { v } from "convex/values";

export const vAuthMethod = v.union(
  v.literal("emailPassword"),
  v.literal("emailPasskey"),
  /** Login com Google (#28): dispensa MFA; o painel não aceita esta sessão. */
  v.literal("google"),
  /** Login liberado pelo celular (#31): quem aprova já provou a passkey, então dispensa MFA. */
  v.literal("phone"),
);

export const vMfaStatus = v.union(
  v.literal("pending"),
  /** MFA obrigatório e sem TOTP cadastrado: a sessão só pode cadastrar (T6). */
  v.literal("enroll_required"),
  v.literal("verified"),
  v.literal("not_required"),
);

/**
 * Tabelas de identidade global e estado de sessão (T4).
 *
 * Credenciais sensíveis (senhas, e-mails verificados, desafios, passkeys e
 * refresh tokens) vivem isoladas nos componentes do Convex Auth v2
 * (`auth`, `authPassword`, `authEmail`, `authPasskey`).
 *
 * `authSessionStates` estende cada sessão do Convex Auth com o método de
 * autenticação e o estado de MFA (`pending` | `verified` | `not_required`),
 * servindo como ponto de extensão para o T6 (MFA TOTP).
 */
export const authTables = {
  users: defineTable({
    createdAt: v.number(),
    lastSignInAt: v.optional(v.number()),
    lastSignInMethod: v.optional(vAuthMethod),
    /**
     * Gancho de extensão para política de MFA (T6).
     * Quando `true`, logins por senha iniciam em `mfaStatus: "pending"`.
     * Logins por passkey sempre dispensam MFA (`not_required`).
     */
    mfaRequired: v.optional(v.boolean()),
    /**
     * A pessoa desconectou o Google (#28): o login pelo Google não religa a conta sozinho
     * pelo e-mail até ela liberar de novo na tela de conta (Conectar).
     */
    googleLinkBlocked: v.optional(v.boolean()),
  }),

  authSessionStates: defineTable({
    sessionId: v.string(),
    userId: v.id("users"),
    authMethod: vAuthMethod,
    mfaStatus: vMfaStatus,
    mfaVerifiedAt: v.optional(v.number()),
    /** Códigos de MFA errados nesta sessão pendente (no limite, a sessão cai). */
    mfaFailedAttempts: v.optional(v.number()),
    /** Sessão temporária (#31): vale até este instante. Ausente = sessão normal. */
    temporaryUntil: v.optional(v.number()),
    /** Navegador e sistema de onde a pessoa entrou (ex.: "Chrome no Windows"). */
    device: v.optional(v.string()),
    createdAt: v.number(),
  })
    .index("by_sessionId", ["sessionId"])
    .index("by_userId", ["userId"]),

  /**
   * Pedido de exclusão da própria conta (#29): código de 6 dígitos mandado ao e-mail da pessoa.
   * Guarda só o hash; uma linha por usuário (um pedido novo substitui o anterior).
   */
  accountDeletionCodes: defineTable({
    userId: v.id("users"),
    codeHash: v.string(),
    expiresAt: v.number(),
    attempts: v.number(),
    createdAt: v.number(),
  }).index("by_userId", ["userId"]),

  /**
   * Conta Google ligada ao usuário (#28). O e-mail fica aqui porque o componente
   * `authEmail` só registra e-mail por desafio com código; os helpers de
   * `lib/userEmails.ts` leem as duas fontes.
   */
  googleIdentities: defineTable({
    userId: v.id("users"),
    /** `sub` do Google: id estável da conta. */
    sub: v.string(),
    /** Normalizado (minúsculas), verificado pelo Google. */
    email: v.string(),
    createdAt: v.number(),
  })
    .index("by_sub", ["sub"])
    .index("by_userId", ["userId"])
    .index("by_email", ["email"]),
};
