import { v, type Infer } from "convex/values";

/** Política de MFA do tenant (#5). Super admin é sempre obrigatório, à parte. */
export const mfaPolicy = v.union(v.literal("off"), v.literal("optional"), v.literal("required"));

/** Configuração de sessão completa (#11). Tempos em segundos. */
export const sessionConfig = v.object({
  accessTokenTtlSec: v.number(),
  refreshIdleSec: v.number(),
  refreshMaxSec: v.number(),
  ssoIdleSec: v.number(),
  ssoMaxSec: v.number(),
});
export type SessionConfig = Infer<typeof sessionConfig>;

/** Sobrescrita parcial: usada na criação do tenant e por client. */
export const sessionConfigPatch = v.object({
  accessTokenTtlSec: v.optional(v.number()),
  refreshIdleSec: v.optional(v.number()),
  refreshMaxSec: v.optional(v.number()),
  ssoIdleSec: v.optional(v.number()),
  ssoMaxSec: v.optional(v.number()),
});
export type SessionConfigPatch = Infer<typeof sessionConfigPatch>;

/** Sessão por client: só o que é do app (tokens e refresh). SSO é da central (tenant). */
export const clientSessionConfig = v.object({
  accessTokenTtlSec: v.optional(v.number()),
  refreshIdleSec: v.optional(v.number()),
  refreshMaxSec: v.optional(v.number()),
});

export const branding = v.object({
  displayName: v.optional(v.string()),
  logoUrl: v.optional(v.string()),
  primaryColor: v.optional(v.string()),
  senderName: v.optional(v.string()),
  senderEmail: v.optional(v.string()),
});

/** Quem fez a ação, para o audit log. */
export const actor = v.union(
  v.object({ type: v.literal("user"), userId: v.id("users") }),
  v.object({ type: v.literal("client"), clientId: v.id("clients") }),
  v.object({ type: v.literal("system") }),
);
export type Actor = Infer<typeof actor>;

/** Blocos da base fixa do token (#12) que um mapper pode ligar/desligar. */
export const tokenBlock = v.union(
  v.literal("access"),
  v.literal("roles"),
  v.literal("grants"),
  v.literal("profile"),
);

/**
 * Mappers declarativos do token (#13): dado, nunca código. A interpretação é da T9;
 * aqui só se guarda e se recusa o que mexe em claim intocável.
 */
export const mapper = v.union(
  v.object({ kind: v.literal("block"), block: tokenBlock, enabled: v.boolean() }),
  v.object({ kind: v.literal("rename"), from: v.string(), to: v.string() }),
  v.object({
    kind: v.literal("flattenGrants"),
    claim: v.string(),
    /** Molde, ex.: "{profile}:{dimension.loja}". */
    template: v.string(),
  }),
  v.object({ kind: v.literal("fixedClaim"), claim: v.string(), value: v.any() }),
  v.object({
    kind: v.literal("userAttribute"),
    claim: v.string(),
    /** Caminho no `metadata` do userProfile, ex.: "empresa.cnpj". */
    path: v.string(),
  }),
  v.object({ kind: v.literal("preset"), preset: v.literal("keycloak") }),
);
export type Mapper = Infer<typeof mapper>;

export const clientType = v.union(v.literal("public"), v.literal("confidential"));
export const signupMode = v.union(v.literal("invite"), v.literal("open"));
export const userPrefsMode = v.union(v.literal("shared"), v.literal("own"), v.literal("off"));
