import { createRemoteJWKSet, jwtVerify, type JWTPayload } from "jose";

export type GateKeyAuthProviderOptions = {
  /** Issuer do tenant, ex.: `https://auth.mmlo.app/t/<slug>`. */
  issuer: string;
  /** `clientId` do app no GateKey (usado como `applicationID` / `aud`). */
  clientId: string;
  /** Opcional: sobrescreve a URL do JWKS (padrão: `<issuer>/jwks`). */
  jwksUrl?: string;
};

export type GateKeyCustomJwtProvider = {
  type: "customJwt";
  applicationID: string;
  issuer: string;
  jwks: string;
  algorithm: "RS256";
};

export type GateKeyAuthConfigOptions<TExtraProvider = Record<string, unknown>> =
  GateKeyAuthProviderOptions & {
    /** Provedores extras (ex.: convivência durante migração do login antigo). */
    extraProviders?: TExtraProvider[];
  };

export type GateKeyGrantDimension = {
  id: string;
  type?: string;
  name?: string;
};

export type GateKeyGrant = {
  profile: string;
  scopes: string[];
  modifiers: string[];
  dimensions: Record<string, GateKeyGrantDimension>;
};

export type GateKeyAccessSummary = {
  profiles: string[];
  scopes: string[];
  modifiers: string[];
};

export type ParsedGateKeyAccess = {
  gv: number | null;
  access: GateKeyAccessSummary;
  roles: string[];
  grants: GateKeyGrant[];
  hasGrantsClaim: boolean;
  truncated: boolean;
};

export type DimensionMatch = Record<string, string> | { key: string; id: string };

export type RequireAccessOptions = {
  profile?: string;
  scope?: string;
  modifier?: string;
  dimension?: DimensionMatch;
};

export type ConvexUserIdentityLike = Record<string, unknown> & {
  tokenIdentifier: string;
  subject: string;
  issuer: string;
  email?: string;
  name?: string;
};

export type ConvexAuthCtxLike = {
  auth: {
    getUserIdentity(): Promise<ConvexUserIdentityLike | null>;
  };
};

export type GateKeyAuthErrorCode = "UNAUTHENTICATED" | "FORBIDDEN";

export class GateKeyAuthError extends Error {
  readonly code: GateKeyAuthErrorCode;

  constructor(code: GateKeyAuthErrorCode, message: string) {
    super(message);
    this.name = "GateKeyAuthError";
    this.code = code;
  }
}

function normalizeIssuer(issuer: string): string {
  return issuer.replace(/\/+$/, "");
}

/**
 * Gera a entrada `customJwt` (RS256) para `convex/auth.config.ts` apontando para o tenant do GateKey.
 */
export function gateKeyAuthProvider(options: GateKeyAuthProviderOptions): GateKeyCustomJwtProvider {
  const issuer = normalizeIssuer(options.issuer);
  return {
    type: "customJwt",
    applicationID: options.clientId,
    issuer,
    jwks: options.jwksUrl ?? `${issuer}/jwks`,
    algorithm: "RS256",
  };
}

/**
 * Gera o objeto completo para exportar como default em `convex/auth.config.ts`.
 */
export function createGateKeyAuthConfig<TExtraProvider = Record<string, unknown>>(
  options: GateKeyAuthConfigOptions<TExtraProvider>,
): { providers: Array<GateKeyCustomJwtProvider | TExtraProvider> } {
  const provider = gateKeyAuthProvider(options);
  return {
    providers: [provider, ...(options.extraProviders ?? [])],
  };
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string");
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function parseGrant(raw: unknown): GateKeyGrant | null {
  const obj = asRecord(raw);
  if (!obj || typeof obj.profile !== "string") return null;

  const dimensions: Record<string, GateKeyGrantDimension> = {};
  const rawDims = asRecord(obj.dimensions);
  if (rawDims) {
    for (const [key, val] of Object.entries(rawDims)) {
      const dimObj = asRecord(val);
      if (dimObj && typeof dimObj.id === "string") {
        const entry: GateKeyGrantDimension = { id: dimObj.id };
        if (typeof dimObj.type === "string") entry.type = dimObj.type;
        if (typeof dimObj.name === "string") entry.name = dimObj.name;
        dimensions[key] = entry;
      } else if (typeof val === "string") {
        dimensions[key] = { id: val };
      }
    }
  }

  return {
    profile: obj.profile,
    scopes: asStringArray(obj.scopes),
    modifiers: asStringArray(obj.modifiers),
    dimensions,
  };
}

function parseMaybeJson(value: unknown): unknown {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

/**
 * Extrai `gv`, `access`, `roles` e `grants` do objeto retornado por `ctx.auth.getUserIdentity()`.
 * Suporta tanto objetos aninhados quanto chaves achatadas com ponto (`access.profiles`, etc.)
 * produzidas pelo provedor `customJwt` do Convex.
 */
export function getAccessFromIdentity(
  identity: Record<string, unknown> | null | undefined,
): ParsedGateKeyAccess {
  if (!identity) {
    return {
      gv: null,
      access: { profiles: [], scopes: [], modifiers: [] },
      roles: [],
      grants: [],
      hasGrantsClaim: false,
      truncated: false,
    };
  }

  const gv = typeof identity.gv === "number" ? identity.gv : null;
  const truncated = identity.gk_truncated === true;

  const rawAccess = asRecord(parseMaybeJson(identity.access));
  const accessProfiles = asStringArray(
    rawAccess?.profiles ?? parseMaybeJson(identity["access.profiles"]),
  );
  const accessScopes = asStringArray(
    rawAccess?.scopes ?? parseMaybeJson(identity["access.scopes"]),
  );
  const accessModifiers = asStringArray(
    rawAccess?.modifiers ?? parseMaybeJson(identity["access.modifiers"]),
  );

  const rawRoles = asStringArray(parseMaybeJson(identity.roles));
  const rawGrants = parseMaybeJson(identity.grants);
  const hasGrantsClaim = Array.isArray(rawGrants);
  const grants = hasGrantsClaim
    ? rawGrants.map(parseGrant).filter((grant): grant is GateKeyGrant => grant !== null)
    : [];

  const roles =
    rawRoles.length > 0
      ? rawRoles
      : accessProfiles.length > 0
        ? accessProfiles
        : [...new Set(grants.map((g) => g.profile))].sort();

  const profiles = accessProfiles.length > 0 ? accessProfiles : roles;

  return {
    gv,
    access: {
      profiles,
      scopes:
        accessScopes.length > 0
          ? accessScopes
          : [...new Set(grants.flatMap((g) => g.scopes))].sort(),
      modifiers:
        accessModifiers.length > 0
          ? accessModifiers
          : [...new Set(grants.flatMap((g) => g.modifiers))].sort(),
    },
    roles,
    grants,
    hasGrantsClaim,
    truncated,
  };
}

function normalizeDimensionMatch(dimension?: DimensionMatch): Array<[string, string]> {
  if (!dimension) return [];
  if (
    "key" in dimension &&
    "id" in dimension &&
    typeof dimension.key === "string" &&
    typeof dimension.id === "string" &&
    Object.keys(dimension).length === 2
  ) {
    return [[dimension.key, dimension.id]];
  }
  return Object.entries(dimension).filter(
    (entry): entry is [string, string] => typeof entry[1] === "string",
  );
}

export function hasAccess(parsed: ParsedGateKeyAccess, requirement: RequireAccessOptions): boolean {
  const { profile, scope, modifier, dimension } = requirement;
  const requiredDims = normalizeDimensionMatch(dimension);

  if (parsed.hasGrantsClaim) {
    return parsed.grants.some((grant) => {
      if (profile && grant.profile !== profile) return false;
      if (scope && !grant.scopes.includes(scope)) return false;
      if (modifier && !grant.modifiers.includes(modifier)) return false;
      for (const [dimKey, dimId] of requiredDims) {
        if (grant.dimensions[dimKey]?.id !== dimId) return false;
      }
      return true;
    });
  }

  if (requiredDims.length > 0) return false;
  if (profile && !parsed.access.profiles.includes(profile) && !parsed.roles.includes(profile)) {
    return false;
  }
  if (scope && !parsed.access.scopes.includes(scope)) return false;
  if (modifier && !parsed.access.modifiers.includes(modifier)) return false;

  if (!profile && !scope && !modifier) {
    return parsed.access.profiles.length > 0 || parsed.roles.length > 0;
  }
  return true;
}

/**
 * Garante que a chamada Convex está autenticada e devolve `identity`.
 */
export async function requireAuth(ctx: ConvexAuthCtxLike): Promise<ConvexUserIdentityLike> {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) {
    throw new GateKeyAuthError("UNAUTHENTICATED", "Autenticação obrigatória.");
  }
  return identity;
}

/**
 * Garante autenticação e verifica `profile`, `scope`, `modifier` e/ou `dimension`
 * contra as claims emitidas pelo GateKey no JWT (`ctx.auth.getUserIdentity()`).
 */
export async function requireAccess(
  ctx: ConvexAuthCtxLike,
  requirement: RequireAccessOptions = {},
): Promise<{ identity: ConvexUserIdentityLike; access: ParsedGateKeyAccess }> {
  const identity = await requireAuth(ctx);
  const access = getAccessFromIdentity(identity);

  if (!hasAccess(access, requirement)) {
    throw new GateKeyAuthError("FORBIDDEN", "Permissão insuficiente para executar esta operação.");
  }

  return { identity, access };
}

// ---- Corte imediato: OIDC Back-Channel Logout ---------------------------------------------

const BACKCHANNEL_LOGOUT_EVENT = "http://schemas.openid.net/event/backchannel-logout";

export type VerifyLogoutTokenOptions = {
  /** O `logout_token` recebido no POST (campo `logout_token` do formulário). */
  token: string;
  /** Issuer do tenant, ex.: `https://auth.mmlo.app/t/<slug>`. */
  issuer: string;
  /** `clientId` do app no GateKey (precisa bater com o `aud`). */
  clientId: string;
  /** Opcional: sobrescreve a URL do JWKS (padrão: `<issuer>/jwks`). */
  jwksUrl?: string;
  /** Tolerância de relógio em segundos (padrão 5). */
  clockToleranceSeconds?: number;
};

export type GateKeyLogoutClaims = {
  /** Id da pessoa no GateKey (o mesmo `identity.subject` do Convex). */
  sub: string;
  /** Versão do acesso da pessoa neste app; tokens com `gv` menor devem ser recusados. */
  gv: number;
  iat: number;
  jti: string;
};

export class GateKeyLogoutTokenError extends Error {
  readonly code = "INVALID_LOGOUT_TOKEN" as const;

  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "GateKeyLogoutTokenError";
  }
}

type RemoteJwks = ReturnType<typeof createRemoteJWKSet>;
const jwksCache = new Map<string, RemoteJwks>();

function remoteJwks(url: string): RemoteJwks {
  let jwks = jwksCache.get(url);
  if (!jwks) {
    jwks = createRemoteJWKSet(new URL(url));
    jwksCache.set(url, jwks);
  }
  return jwks;
}

/**
 * Valida o `logout_token` do GateKey (OIDC Back-Channel Logout 1.0): assinatura RS256 pelo JWKS
 * do tenant, `iss`, `aud`, `exp`, `typ: logout+jwt`, o evento de logout e a ausência de `nonce`.
 * Devolve `{ sub, gv, iat, jti }` ou lança `GateKeyLogoutTokenError`.
 */
export async function verifyLogoutToken(
  options: VerifyLogoutTokenOptions,
): Promise<GateKeyLogoutClaims> {
  const issuer = normalizeIssuer(options.issuer);
  const jwksUrl = options.jwksUrl ?? `${issuer}/jwks`;

  let payload: JWTPayload;
  try {
    ({ payload } = await jwtVerify(options.token, remoteJwks(jwksUrl), {
      issuer,
      audience: options.clientId,
      algorithms: ["RS256"],
      typ: "logout+jwt",
      requiredClaims: ["iss", "aud", "sub", "iat", "exp", "jti"],
      clockTolerance: options.clockToleranceSeconds ?? 5,
    }));
  } catch (cause) {
    throw new GateKeyLogoutTokenError("logout_token inválido.", { cause });
  }

  const events = asRecord(payload.events);
  if (!events || !asRecord(events[BACKCHANNEL_LOGOUT_EVENT])) {
    throw new GateKeyLogoutTokenError("logout_token sem o evento de back-channel logout.");
  }
  if ("nonce" in payload) {
    throw new GateKeyLogoutTokenError("logout_token não pode ter nonce.");
  }
  const { sub, iat, jti, gv } = payload as JWTPayload & { gv?: unknown };
  if (
    typeof sub !== "string" ||
    typeof jti !== "string" ||
    typeof iat !== "number" ||
    typeof gv !== "number" ||
    !Number.isFinite(gv)
  ) {
    throw new GateKeyLogoutTokenError("logout_token sem sub, jti, iat ou gv válidos.");
  }
  return { sub, gv, iat, jti };
}

export type RevocationRecord = {
  /** `gv` do último logout_token recebido para a pessoa. */
  gv: number;
  /** Quando o app gravou o aviso (ms, `Date.now()`). */
  revokedAt: number;
};

/**
 * Conferência pura para o app: `true` quando o access token da pessoa deve ser recusado.
 * `tokenGv` vem do token (`getAccessFromIdentity(identity).gv`); `tokenIat` (segundos) só
 * entra quando o token não traz `gv`. Sem aviso gravado (`revocation` vazio), nada é recusado.
 */
export function isTokenRevoked(
  token: { tokenGv?: number | null; tokenIat?: number | null },
  revocation: RevocationRecord | null | undefined,
): boolean {
  if (!revocation) return false;
  if (typeof token.tokenGv === "number") return token.tokenGv < revocation.gv;
  if (typeof token.tokenIat === "number") return token.tokenIat * 1000 <= revocation.revokedAt;
  return true;
}
