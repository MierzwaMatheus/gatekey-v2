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

export const loginPageLayout = v.union(v.literal("centered"), v.literal("split"));
export const loginPageTheme = v.union(
  v.literal("gatekey"),
  v.literal("light"),
  v.literal("dark"),
  v.literal("system"),
);

export const loginPageConfig = v.object({
  layout: v.optional(loginPageLayout),
  theme: v.optional(loginPageTheme),
  /** Cores opcionais (CSS color/hex): sobrescrevem o tema escolhido. */
  pageBg: v.optional(v.string()),
  cardBg: v.optional(v.string()),
  accentColor: v.optional(v.string()),
  /** Texto do botão principal. Ausente: branco ou preto, o que mais se lê sobre a cor do botão. */
  buttonFg: v.optional(v.string()),
  /** Texto e borda dos botões secundários (ex.: Recusar, Entrar com passkey). */
  secondaryButtonFg: v.optional(v.string()),
  secondaryButtonBorder: v.optional(v.string()),
  /** Cores do painel lateral no layout `split`. */
  panelBg: v.optional(v.string()),
  panelFg: v.optional(v.string()),
  panelAccent: v.optional(v.string()),
  /** Logos adicionais (além de `branding.logoUrl`). */
  logoDarkUrl: v.optional(v.string()),
  panelLogoUrl: v.optional(v.string()),
  compactLogoUrl: v.optional(v.string()),
  compactLogoDarkUrl: v.optional(v.string()),
  /** Textos da tela de login. */
  title: v.optional(v.string()),
  subtitle: v.optional(v.string()),
  tagline: v.optional(v.string()),
  noticeTitle: v.optional(v.string()),
  noticeBody: v.optional(v.string()),
  /** Controles visuais configuráveis por client. */
  showPasskey: v.optional(v.boolean()),
  showResetPassword: v.optional(v.boolean()),
  showSignupLink: v.optional(v.boolean()),
  showGateKeyBadge: v.optional(v.boolean()),
  showMmloFooter: v.optional(v.boolean()),
  /** Modo livre: CSS customizado e slots HTML sanitizados na renderização. */
  customCss: v.optional(v.string()),
  customPanelHtml: v.optional(v.string()),
  customHeaderHtml: v.optional(v.string()),
  customFooterHtml: v.optional(v.string()),
});
export type LoginPageConfig = Infer<typeof loginPageConfig>;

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

/** Onde um mapper age: access token (padrão), id_token ou resposta do `/userinfo`. */
export const mapperTarget = v.union(
  v.literal("access_token"),
  v.literal("id_token"),
  v.literal("userinfo"),
);
export type MapperTarget = Infer<typeof mapperTarget>;

const targets = v.optional(v.array(mapperTarget));

/**
 * Mappers declarativos do token (#13): dado, nunca código. Validação em `lib/mappers.ts`,
 * aplicação em `oidc/claims.ts`. Sem `targets`, o mapper vale só no access token.
 */
export const mapper = v.union(
  v.object({ kind: v.literal("block"), block: tokenBlock, enabled: v.boolean(), targets }),
  v.object({ kind: v.literal("rename"), from: v.string(), to: v.string(), targets }),
  v.object({
    kind: v.literal("flattenGrants"),
    claim: v.string(),
    /** Molde, ex.: "{profile}:{dimension.loja}". */
    template: v.string(),
    targets,
  }),
  v.object({ kind: v.literal("fixedClaim"), claim: v.string(), value: v.any(), targets }),
  v.object({
    kind: v.literal("userAttribute"),
    claim: v.string(),
    /** Caminho no `metadata` do userProfile, ex.: "metadata.empresa.cnpj". */
    path: v.string(),
    targets,
  }),
  v.object({ kind: v.literal("preset"), preset: v.literal("keycloak"), targets }),
);
export type Mapper = Infer<typeof mapper>;

export const clientType = v.union(v.literal("public"), v.literal("confidential"));
export const signupMode = v.union(v.literal("invite"), v.literal("open"));
export const userPrefsMode = v.union(v.literal("shared"), v.literal("own"), v.literal("off"));
