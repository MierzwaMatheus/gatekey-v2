import { internal } from "../_generated/api";
import type { ActionCtx } from "../_generated/server";
import { signJwt } from "../keyring/actions";
import { verifyClientSecret } from "../lib/clientSecret";
import { resolveTokenScopes } from "../lib/managementScopes";
import { RateLimitError, enforceRateLimit } from "../rateLimit";
import { buildAccessClaims } from "./claims";
import { tenantIssuer } from "./config";
import { buildStrictCorsHeaders, isOriginAllowed, resolveClientWebOrigins } from "./cors";
import { verifyPkceS256 } from "./pkce";
import { parseScopes } from "./store";
import { generateJti, generateOpaqueToken, hashOpaqueToken } from "./tokens";

const TOKEN_HEADERS: Record<string, string> = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
  Pragma: "no-cache",
};

function tokenJson(body: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...TOKEN_HEADERS, ...extra },
  });
}

function tokenError(
  error: string,
  description: string,
  status = 400,
  extra: Record<string, string> = {},
): Response {
  return tokenJson({ error, error_description: description }, status, extra);
}

export function extractClientIp(request: Request): string {
  const xff = request.headers.get("x-forwarded-for");
  if (xff) {
    const first = xff.split(",")[0]?.trim();
    if (first) return first;
  }
  return (
    request.headers.get("cf-connecting-ip")?.trim() ||
    request.headers.get("x-real-ip")?.trim() ||
    "unknown"
  );
}

export function extractClientCredentials(
  request: Request,
  form: URLSearchParams,
): { clientId: string; clientSecret?: string } | null {
  const authHeader = request.headers.get("authorization");
  let basicId: string | undefined;
  let basicSecret: string | undefined;

  if (authHeader && authHeader.toLowerCase().startsWith("basic ")) {
    try {
      const decoded = atob(authHeader.slice(6).trim());
      const colon = decoded.indexOf(":");
      if (colon === -1) return null;
      basicId = decodeURIComponent(decoded.slice(0, colon));
      basicSecret = decodeURIComponent(decoded.slice(colon + 1));
    } catch {
      return null;
    }
  }

  const formId = form.get("client_id") ?? undefined;
  const formSecret = form.get("client_secret") ?? undefined;

  if (basicId && formId && basicId !== formId) return null;
  const clientId = basicId ?? formId;
  if (!clientId) return null;

  return {
    clientId,
    clientSecret: basicSecret ?? formSecret,
  };
}

export async function handleToken(
  ctx: ActionCtx,
  slug: string,
  request: Request,
): Promise<Response> {
  const origin = request.headers.get("origin");
  let corsHeaders: Record<string, string> = buildStrictCorsHeaders(origin, false);

  const rawBody = await request.text();
  const form = new URLSearchParams(rawBody);
  const grantType = form.get("grant_type") ?? "";

  if (!grantType) {
    return tokenError("invalid_request", "grant_type é obrigatório.", 400, corsHeaders);
  }

  const creds = extractClientCredentials(request, form);
  if (!creds) {
    return tokenError(
      "invalid_client",
      "Credenciais de client ausentes ou malformadas.",
      401,
      corsHeaders,
    );
  }

  const resolved = await ctx.runQuery(internal.oidc.store.getTenantAndClient, {
    slug,
    clientId: creds.clientId,
  });
  if (!resolved) {
    return tokenError("invalid_request", `Tenant "${slug}" não encontrado.`, 404, corsHeaders);
  }

  const { tenant, client, session } = resolved;
  if (client && !client.disabled) {
    corsHeaders = buildStrictCorsHeaders(
      origin,
      isOriginAllowed(origin, resolveClientWebOrigins(client)),
    );
  }

  // Rate limit da T8 por IP e por clientId
  const clientIp = extractClientIp(request);
  try {
    await enforceRateLimit(ctx, "token.ip", clientIp, {
      tenantId: tenant._id,
      clientId: client?._id,
    });
    await enforceRateLimit(ctx, "token.client", creds.clientId, {
      tenantId: tenant._id,
      clientId: client?._id,
    });
  } catch (err) {
    if (err instanceof RateLimitError) {
      return tokenError("temporarily_unavailable", err.data.message, 429, {
        ...corsHeaders,
        "Retry-After": String(err.data.retryAfter),
      });
    }
    throw err;
  }

  if (!client || client.disabled || !session) {
    return tokenError("invalid_client", "Client inválido ou desativado.", 401, corsHeaders);
  }

  // Autenticação do client confidencial com verifyClientSecret da T1
  if (client.type === "confidential") {
    if (
      !creds.clientSecret ||
      !client.secretHash ||
      !(await verifyClientSecret(creds.clientSecret, client.secretHash))
    ) {
      await ctx.runMutation(internal.audit.record, {
        actor: { type: "client", clientId: client._id },
        action: "oidc.client_auth_failed",
        target: { type: "client", id: client._id },
        tenantId: tenant._id,
        clientId: client._id,
        details: { grantType },
      });
      return tokenError("invalid_client", "Segredo do client inválido.", 401, {
        ...corsHeaders,
        "WWW-Authenticate": 'Basic realm="gatekey"',
      });
    }
  }

  const issuer = tenantIssuer(tenant.slug);

  if (grantType === "authorization_code") {
    const code = form.get("code") ?? "";
    const redirectUri = form.get("redirect_uri") ?? "";
    const codeVerifier = form.get("code_verifier") ?? "";

    if (!code || !redirectUri) {
      return tokenError("invalid_request", "code e redirect_uri são obrigatórios.");
    }

    const codeHash = await hashOpaqueToken(code);
    const consumed = await ctx.runMutation(internal.oidc.store.consumeAuthCode, {
      codeHash,
      tenantId: tenant._id,
      clientDocId: client._id,
      redirectUri,
    });
    if (!consumed.ok) {
      return tokenError("invalid_grant", "Authorization code inválido, expirado ou reutilizado.");
    }

    if (consumed.codeChallenge || client.type === "public") {
      if (
        !consumed.codeChallenge ||
        !codeVerifier ||
        !(await verifyPkceS256(codeVerifier, consumed.codeChallenge))
      ) {
        return tokenError("invalid_grant", "Verificação PKCE falhou.");
      }
    }

    const userCtx = await ctx.runQuery(internal.oidc.store.getUserTokenContext, {
      userId: consumed.userId,
      clientDocId: client._id,
    });

    const accessClaims = buildAccessClaims({
      gv: userCtx.gv,
      email: userCtx.email,
      profileMetadata: userCtx.profileMetadata,
      grants: userCtx.grants,
    });

    const accessSigned = await signJwt(ctx, {
      issuer,
      audience: client.clientId,
      subject: consumed.userId,
      ttlSeconds: session.accessTokenTtlSec,
      typ: "at+jwt",
      payload: {
        jti: generateJti(),
        scope: consumed.scope,
        ...accessClaims,
      },
    });

    const scopes = parseScopes(consumed.scope);
    let idToken: string | undefined;
    if (scopes.includes("openid")) {
      const idPayload: Record<string, unknown> = {
        auth_time: consumed.authTime,
      };
      if (consumed.nonce) idPayload.nonce = consumed.nonce;
      if (scopes.includes("email") && userCtx.email) {
        idPayload.email = userCtx.email;
        idPayload.email_verified = true;
      }
      const idSigned = await signJwt(ctx, {
        issuer,
        audience: client.clientId,
        subject: consumed.userId,
        ttlSeconds: session.accessTokenTtlSec,
        typ: "JWT",
        payload: idPayload,
      });
      idToken = idSigned.token;
    }

    const refreshToken = generateOpaqueToken(32);
    const refreshTokenHash = await hashOpaqueToken(refreshToken);
    const familyId = generateOpaqueToken(16);

    await ctx.runMutation(internal.oidc.store.createRefreshToken, {
      tokenHash: refreshTokenHash,
      familyId,
      tenantId: tenant._id,
      clientDocId: client._id,
      userId: consumed.userId,
      sessionId: consumed.sessionId,
      scope: consumed.scope,
      nonce: consumed.nonce,
      refreshIdleSec: session.refreshIdleSec,
      refreshMaxSec: session.refreshMaxSec,
    });

    return tokenJson(
      {
        access_token: accessSigned.token,
        token_type: "Bearer",
        expires_in: session.accessTokenTtlSec,
        refresh_token: refreshToken,
        scope: consumed.scope,
        ...(idToken ? { id_token: idToken } : {}),
      },
      200,
      corsHeaders,
    );
  }

  if (grantType === "refresh_token") {
    const oldRefreshToken = form.get("refresh_token") ?? "";
    if (!oldRefreshToken) {
      return tokenError("invalid_request", "refresh_token é obrigatório.", 400, corsHeaders);
    }

    const oldTokenHash = await hashOpaqueToken(oldRefreshToken);
    const newRefreshToken = generateOpaqueToken(32);
    const newTokenHash = await hashOpaqueToken(newRefreshToken);

    const rotated = await ctx.runMutation(internal.oidc.store.rotateRefreshToken, {
      oldTokenHash,
      newTokenHash,
      tenantId: tenant._id,
      clientDocId: client._id,
      refreshIdleSec: session.refreshIdleSec,
    });

    if (!rotated.ok) {
      return tokenError(
        "invalid_grant",
        "Refresh token inválido, expirado ou revogado.",
        400,
        corsHeaders,
      );
    }

    const userCtx = await ctx.runQuery(internal.oidc.store.getUserTokenContext, {
      userId: rotated.userId,
      clientDocId: client._id,
    });

    const accessClaims = buildAccessClaims({
      gv: userCtx.gv,
      email: userCtx.email,
      profileMetadata: userCtx.profileMetadata,
      grants: userCtx.grants,
    });

    const accessSigned = await signJwt(ctx, {
      issuer,
      audience: client.clientId,
      subject: rotated.userId,
      ttlSeconds: session.accessTokenTtlSec,
      typ: "at+jwt",
      payload: {
        jti: generateJti(),
        scope: rotated.scope,
        ...accessClaims,
      },
    });

    const scopes = parseScopes(rotated.scope);
    let idToken: string | undefined;
    if (scopes.includes("openid")) {
      const idPayload: Record<string, unknown> = {};
      if (scopes.includes("email") && userCtx.email) {
        idPayload.email = userCtx.email;
        idPayload.email_verified = true;
      }
      const idSigned = await signJwt(ctx, {
        issuer,
        audience: client.clientId,
        subject: rotated.userId,
        ttlSeconds: session.accessTokenTtlSec,
        typ: "JWT",
        payload: idPayload,
      });
      idToken = idSigned.token;
    }

    return tokenJson(
      {
        access_token: accessSigned.token,
        token_type: "Bearer",
        expires_in: session.accessTokenTtlSec,
        refresh_token: newRefreshToken,
        scope: rotated.scope,
        ...(idToken ? { id_token: idToken } : {}),
      },
      200,
      corsHeaders,
    );
  }

  if (grantType === "client_credentials") {
    if (client.type !== "confidential") {
      return tokenError(
        "unauthorized_client",
        "client_credentials exige um client confidencial.",
        400,
        corsHeaders,
      );
    }

    // Só escopos da Management API que o client tem permissão de pedir (`managementScopes`).
    const requestedScope = resolveTokenScopes(
      client.managementScopes,
      parseScopes(form.get("scope") ?? ""),
    ).join(" ");
    const accessSigned = await signJwt(ctx, {
      issuer,
      audience: client.clientId,
      subject: client.clientId,
      ttlSeconds: session.accessTokenTtlSec,
      typ: "at+jwt",
      payload: {
        jti: generateJti(),
        tenant: tenant.slug,
        scope: requestedScope,
        client_credentials: true,
      },
    });

    await ctx.runMutation(internal.audit.record, {
      actor: { type: "client", clientId: client._id },
      action: "oidc.client_credentials_issued",
      target: { type: "client", id: client._id },
      tenantId: tenant._id,
      clientId: client._id,
      details: { scope: requestedScope },
    });

    return tokenJson(
      {
        access_token: accessSigned.token,
        token_type: "Bearer",
        expires_in: session.accessTokenTtlSec,
        scope: requestedScope,
      },
      200,
      corsHeaders,
    );
  }

  return tokenError(
    "unsupported_grant_type",
    `grant_type "${grantType}" não é suportado.`,
    400,
    corsHeaders,
  );
}
