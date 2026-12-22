import { internal } from "../_generated/api";
import type { ActionCtx } from "../_generated/server";
import { signJwt } from "../keyring/actions";
import { verifyClientSecret } from "../lib/clientSecret";
import { resolveTokenScopes } from "../lib/managementScopes";
import { RateLimitError, enforceRateLimit } from "../rateLimit";
import { tenantIssuer } from "./config";
import { buildStrictCorsHeaders, isOriginAllowed, resolveClientWebOrigins } from "./cors";
import { issueUserTokens } from "./issueTokens";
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

/** Access token de sessão temporária (#31) não passa do prazo dela. */
function cappedTtl(ttlSec: number, temporaryUntil: number | undefined): number {
  if (temporaryUntil === undefined) return ttlSec;
  return Math.max(1, Math.min(ttlSec, Math.floor((temporaryUntil - Date.now()) / 1000)));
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
  // IP que o Convex viu na conexão; cabeçalhos como X-Forwarded-For o cliente forja.
  const clientIp = (await ctx.meta.getRequestMetadata()).ip ?? "unknown";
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

    const ttlSeconds = cappedTtl(session.accessTokenTtlSec, consumed.temporaryUntil);
    const { accessToken, idToken } = await issueUserTokens(ctx, {
      issuer,
      client,
      ttlSeconds,
      userId: consumed.userId,
      scope: consumed.scope,
      idTokenProtocolClaims: {
        auth_time: consumed.authTime,
        ...(consumed.nonce ? { nonce: consumed.nonce } : {}),
      },
    });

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
        access_token: accessToken,
        token_type: "Bearer",
        expires_in: ttlSeconds,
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

    const ttlSeconds = cappedTtl(session.accessTokenTtlSec, rotated.temporaryUntil);
    const { accessToken, idToken } = await issueUserTokens(ctx, {
      issuer,
      client,
      ttlSeconds,
      userId: rotated.userId,
      scope: rotated.scope,
    });

    return tokenJson(
      {
        access_token: accessToken,
        token_type: "Bearer",
        expires_in: ttlSeconds,
        refresh_token: newRefreshToken,
        scope: rotated.scope,
        ...(idToken ? { id_token: idToken } : {}),
      },
      200,
      corsHeaders,
    );
  }

  if (grantType === "client_credentials") {
    // App público só com credencial de servidor (o secret do confidencial já foi conferido acima).
    if (client.type !== "confidential") {
      if (!client.serverSecretHash) {
        return tokenError(
          "unauthorized_client",
          "client_credentials exige client confidencial ou credencial de servidor.",
          400,
          corsHeaders,
        );
      }
      if (
        !creds.clientSecret ||
        !(await verifyClientSecret(creds.clientSecret, client.serverSecretHash))
      ) {
        await ctx.runMutation(internal.audit.record, {
          actor: { type: "client", clientId: client._id },
          action: "oidc.client_auth_failed",
          target: { type: "client", id: client._id },
          tenantId: tenant._id,
          clientId: client._id,
          details: { grantType },
        });
        return tokenError("invalid_client", "Credencial de servidor inválida.", 401, {
          ...corsHeaders,
          "WWW-Authenticate": 'Basic realm="gatekey"',
        });
      }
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
