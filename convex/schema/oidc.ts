import { defineTable } from "convex/server";
import { v } from "convex/values";

/**
 * Tabelas do núcleo OIDC/OAuth (T5):
 * - `oidcAuthRequests`: requisições pendentes de `/authorize` aguardando login/consent na SPA.
 * - `oidcConsents`: consentimentos já concedidos por usuário + client.
 * - `oidcAuthCodes`: authorization codes de uso único (60s), guardados apenas como hash SHA-256.
 * - `oidcRefreshTokens`: refresh tokens rotativos de uso único com família e detecção de reuso.
 * - `oidcSsoSessions`: sessão SSO na central (padrão 30d máx. / 7d idle), ligada ao Convex Auth.
 * - `oidcUserBlocks`: bloqueios de usuário (global, por tenant ou por client) que derrubam refresh na hora.
 */
export const oidcTables = {
  oidcAuthRequests: defineTable({
    requestId: v.string(),
    tenantId: v.id("tenants"),
    tenantSlug: v.string(),
    clientDocId: v.id("clients"),
    clientId: v.string(),
    redirectUri: v.string(),
    scope: v.string(),
    state: v.optional(v.string()),
    nonce: v.optional(v.string()),
    codeChallenge: v.optional(v.string()),
    codeChallengeMethod: v.optional(v.literal("S256")),
    prompt: v.optional(v.string()),
    status: v.union(v.literal("pending"), v.literal("completed"), v.literal("denied")),
    /** Motivo da negação (tela /erro do GateKey): NOT_INVITED, REVOKED, USER_BLOCKED... */
    deniedReason: v.optional(v.string()),
    createdAt: v.number(),
    expiresAt: v.number(),
  })
    .index("by_requestId", ["requestId"])
    .index("by_expiresAt", ["expiresAt"]),

  oidcConsents: defineTable({
    tenantId: v.id("tenants"),
    clientId: v.id("clients"),
    userId: v.id("users"),
    scopes: v.array(v.string()),
    grantedAt: v.number(),
    updatedAt: v.number(),
  }).index("by_user_client", ["userId", "clientId"]),

  oidcAuthCodes: defineTable({
    codeHash: v.string(),
    tenantId: v.id("tenants"),
    clientId: v.id("clients"),
    userId: v.id("users"),
    sessionId: v.string(),
    redirectUri: v.string(),
    scope: v.string(),
    nonce: v.optional(v.string()),
    codeChallenge: v.optional(v.string()),
    codeChallengeMethod: v.optional(v.literal("S256")),
    authTime: v.number(),
    createdAt: v.number(),
    expiresAt: v.number(),
    usedAt: v.optional(v.number()),
  })
    .index("by_codeHash", ["codeHash"])
    .index("by_expiresAt", ["expiresAt"]),

  oidcRefreshTokens: defineTable({
    tokenHash: v.string(),
    familyId: v.string(),
    tenantId: v.id("tenants"),
    clientId: v.id("clients"),
    userId: v.id("users"),
    sessionId: v.string(),
    scope: v.string(),
    nonce: v.optional(v.string()),
    status: v.union(v.literal("active"), v.literal("rotated"), v.literal("revoked")),
    createdAt: v.number(),
    idleExpiresAt: v.number(),
    absoluteExpiresAt: v.number(),
    rotatedAt: v.optional(v.number()),
    revokedAt: v.optional(v.number()),
    revokedReason: v.optional(v.string()),
  })
    .index("by_tokenHash", ["tokenHash"])
    .index("by_familyId", ["familyId"])
    .index("by_user_client", ["userId", "clientId"])
    .index("by_user", ["userId"])
    .index("by_sessionId", ["sessionId"])
    .index("by_absoluteExpiresAt", ["absoluteExpiresAt"]),

  oidcSsoSessions: defineTable({
    tokenHash: v.string(),
    sessionId: v.string(),
    userId: v.id("users"),
    createdAt: v.number(),
    lastActiveAt: v.number(),
    idleExpiresAt: v.number(),
    absoluteExpiresAt: v.number(),
    revokedAt: v.optional(v.number()),
  })
    .index("by_tokenHash", ["tokenHash"])
    .index("by_sessionId", ["sessionId"])
    .index("by_userId", ["userId"]),

  /** Códigos efêmeros de uso único (60s) para troca em POST /t/<slug>/session pelo cookie HttpOnly `gk_sso`. */
  oidcSessionHandoffs: defineTable({
    codeHash: v.string(),
    browserBindingHash: v.optional(v.string()),
    tenantId: v.id("tenants"),
    ssoSessionId: v.id("oidcSsoSessions"),
    redirectUrl: v.string(),
    createdAt: v.number(),
    expiresAt: v.number(),
    usedAt: v.optional(v.number()),
  })
    .index("by_codeHash", ["codeHash"])
    .index("by_expiresAt", ["expiresAt"]),

  oidcUserBlocks: defineTable({
    userId: v.id("users"),
    tenantId: v.optional(v.id("tenants")),
    clientId: v.optional(v.id("clients")),
    reason: v.optional(v.string()),
    blockedAt: v.number(),
  })
    .index("by_user", ["userId"])
    .index("by_user_client", ["userId", "clientId"]),
};
