import {
  createLocalJWKSet,
  createRemoteJWKSet,
  decodeJwt,
  jwtVerify,
  type JSONWebKeySet,
  type JWTPayload,
  type JWTVerifyGetKey,
} from "jose";

export type VerifyIdTokenOptions = {
  issuer: string;
  clientId: string;
  expectedNonce?: string;
  jwks?: JSONWebKeySet;
  jwksUri?: string;
  jwksResolver?: JWTVerifyGetKey;
  fetch?: typeof fetch;
  clockToleranceSeconds?: number;
};

export type VerifiedIdTokenPayload = JWTPayload & {
  sub: string;
  nonce?: string;
  email?: string;
  email_verified?: boolean;
  name?: string;
  picture?: string;
};

function normalizeIssuer(issuer: string): string {
  return issuer.replace(/\/+$/, "");
}

function createFetchBackedJwks(jwksUri: string, customFetch: typeof fetch): JWTVerifyGetKey {
  let cached: JWTVerifyGetKey | null = null;
  return async (protectedHeader, token) => {
    if (!cached) {
      const response = await customFetch(jwksUri, {
        headers: { Accept: "application/json" },
      });
      if (!response.ok) {
        throw new Error(`Falha ao buscar JWKS (${response.status})`);
      }
      const keySet = (await response.json()) as JSONWebKeySet;
      cached = createLocalJWKSet(keySet);
    }
    return cached(protectedHeader, token);
  };
}

export function createJwksKeyResolver(options: {
  issuer: string;
  jwks?: JSONWebKeySet;
  jwksUri?: string;
  jwksResolver?: JWTVerifyGetKey;
  fetch?: typeof fetch;
}): JWTVerifyGetKey {
  if (options.jwksResolver) return options.jwksResolver;
  if (options.jwks) return createLocalJWKSet(options.jwks);
  const jwksUri = options.jwksUri ?? `${normalizeIssuer(options.issuer)}/jwks`;
  if (options.fetch) {
    return createFetchBackedJwks(jwksUri, options.fetch);
  }
  return createRemoteJWKSet(new URL(jwksUri));
}

export async function verifyIdToken(
  idToken: string,
  options: VerifyIdTokenOptions,
): Promise<VerifiedIdTokenPayload> {
  const issuer = normalizeIssuer(options.issuer);
  const keyResolver = createJwksKeyResolver(options);

  const { payload } = await jwtVerify(idToken, keyResolver, {
    issuer,
    audience: options.clientId,
    algorithms: ["RS256"],
    clockTolerance: options.clockToleranceSeconds ?? 5,
  });

  if (typeof payload.sub !== "string" || payload.sub.length === 0) {
    throw new Error("id_token sem claim sub válida.");
  }

  if (options.expectedNonce !== undefined) {
    if (typeof payload.nonce !== "string" || payload.nonce !== options.expectedNonce) {
      throw new Error("id_token com nonce inválido ou ausente.");
    }
  }

  return payload as VerifiedIdTokenPayload;
}

export function decodeTokenClaims(token: string): Record<string, unknown> {
  return decodeJwt(token) as Record<string, unknown>;
}
