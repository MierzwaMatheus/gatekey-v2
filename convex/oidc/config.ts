const DEFAULT_ISSUER_BASE_URL = "https://auth.mmlo.app";
const DEFAULT_SPA_BASE_URL = "http://localhost:5173";

function trimTrailingSlash(url: string): string {
  return url.replace(/\/+$/, "");
}

/** Base URL pública do issuer (env `ISSUER_BASE_URL`, padrão `https://auth.mmlo.app`). */
export function getIssuerBaseUrl(): string {
  return trimTrailingSlash(process.env.ISSUER_BASE_URL || DEFAULT_ISSUER_BASE_URL);
}

/** Base URL da SPA do GateKey (`/login`, `/consent`, env `SITE_URL`). */
export function getSpaBaseUrl(): string {
  return trimTrailingSlash(process.env.SITE_URL || DEFAULT_SPA_BASE_URL);
}

/** Issuer canônico do tenant: `<ISSUER_BASE_URL>/t/<slug>`. */
export function tenantIssuer(slug: string): string {
  return `${getIssuerBaseUrl()}/t/${slug}`;
}

export type OidcDiscoveryDocument = {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  userinfo_endpoint: string;
  jwks_uri: string;
  end_session_endpoint: string;
  revocation_endpoint: string;
  response_types_supported: string[];
  subject_types_supported: string[];
  id_token_signing_alg_values_supported: string[];
  scopes_supported: string[];
  token_endpoint_auth_methods_supported: string[];
  grant_types_supported: string[];
  code_challenge_methods_supported: string[];
  backchannel_logout_supported: boolean;
  backchannel_logout_session_supported: boolean;
  claims_supported: string[];
};

export function buildDiscoveryDocument(slug: string): OidcDiscoveryDocument {
  const issuer = tenantIssuer(slug);
  return {
    issuer,
    authorization_endpoint: `${issuer}/authorize`,
    token_endpoint: `${issuer}/token`,
    userinfo_endpoint: `${issuer}/userinfo`,
    jwks_uri: `${issuer}/jwks`,
    end_session_endpoint: `${issuer}/logout`,
    revocation_endpoint: `${issuer}/revoke`,
    response_types_supported: ["code"],
    subject_types_supported: ["public"],
    id_token_signing_alg_values_supported: ["RS256"],
    scopes_supported: ["openid", "profile", "email", "offline_access"],
    token_endpoint_auth_methods_supported: ["client_secret_basic", "client_secret_post", "none"],
    grant_types_supported: ["authorization_code", "refresh_token", "client_credentials"],
    code_challenge_methods_supported: ["S256"],
    // Back-Channel Logout 1.0: sem `sid` (sem logout por sessão), só por pessoa (`sub`).
    backchannel_logout_supported: true,
    backchannel_logout_session_supported: false,
    claims_supported: [
      "sub",
      "iss",
      "aud",
      "exp",
      "iat",
      "jti",
      "nonce",
      "auth_time",
      "email",
      "email_verified",
      "gv",
      "access",
      "roles",
      "grants",
      "profile",
    ],
  };
}
