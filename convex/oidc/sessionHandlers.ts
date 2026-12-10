import { decodeJwt } from "jose";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { ActionCtx } from "../_generated/server";
import { verifyJwt } from "../keyring/actions";
import { verifyClientSecret } from "../lib/clientSecret";
import { getSpaBaseUrl, tenantIssuer } from "./config";
import { buildStrictCorsHeaders, isOriginAllowed, resolveClientWebOrigins } from "./cors";
import {
  SSO_COOKIE_NAME,
  jsonResponse,
  oauthErrorResponse,
  readCookie,
  redirectResponse,
} from "./httpHandlers";
import { matchRedirectUri } from "./redirect";
import { parseScopes } from "./store";
import { extractClientCredentials } from "./tokenHandler";
import { hashOpaqueToken } from "./tokens";

function extractBearerToken(request: Request): string | null {
  const auth = request.headers.get("authorization");
  if (!auth || !auth.toLowerCase().startsWith("bearer ")) return null;
  const token = auth.slice(7).trim();
  return token || null;
}

/**
 * `GET` / `POST /t/<slug>/userinfo` (OIDC Core §5.3).
 * Valida o access token JWT contra o chaveiro (T2) e o issuer do tenant, rejeita
 * tokens `client_credentials` e devolve `sub`, `email`, `email_verified` e `profile`.
 */
export async function handleUserInfo(
  ctx: ActionCtx,
  slug: string,
  request: Request,
): Promise<Response> {
  const origin = request.headers.get("origin");
  let corsHeaders = buildStrictCorsHeaders(origin, false);

  const token = extractBearerToken(request);
  if (!token) {
    return oauthErrorResponse("invalid_token", "Token Bearer ausente.", 401, {
      ...corsHeaders,
      "WWW-Authenticate": 'Bearer error="invalid_token"',
    });
  }

  let aud: string | undefined;
  try {
    const decoded = decodeJwt(token);
    if (typeof decoded.aud === "string") aud = decoded.aud;
    else if (Array.isArray(decoded.aud) && typeof decoded.aud[0] === "string") {
      aud = decoded.aud[0];
    }
  } catch {
    return oauthErrorResponse("invalid_token", "Token malformado.", 401, {
      ...corsHeaders,
      "WWW-Authenticate": 'Bearer error="invalid_token"',
    });
  }

  if (!aud) {
    return oauthErrorResponse("invalid_token", "Audience ausente no token.", 401, {
      ...corsHeaders,
      "WWW-Authenticate": 'Bearer error="invalid_token"',
    });
  }

  const resolved = await ctx.runQuery(internal.oidc.store.getTenantAndClient, {
    slug,
    clientId: aud,
  });
  if (!resolved || !resolved.client || resolved.client.disabled) {
    return oauthErrorResponse("invalid_token", "Token inválido para este tenant.", 401, {
      ...corsHeaders,
      "WWW-Authenticate": 'Bearer error="invalid_token"',
    });
  }

  corsHeaders = buildStrictCorsHeaders(
    origin,
    isOriginAllowed(origin, resolveClientWebOrigins(resolved.client)),
  );

  const verified = await verifyJwt(ctx, token, {
    issuer: tenantIssuer(resolved.tenant.slug),
    audience: resolved.client.clientId,
  });
  if (!verified.valid || !verified.payload.sub || verified.payload.client_credentials === true) {
    return oauthErrorResponse("invalid_token", "Token inválido ou expirado.", 401, {
      ...corsHeaders,
      "WWW-Authenticate": 'Bearer error="invalid_token"',
    });
  }

  const info = await ctx.runQuery(internal.oidc.store.getUserInfoContext, {
    userId: verified.payload.sub as Id<"users">,
    tenantId: resolved.tenant._id,
    clientDocId: resolved.client._id,
  });
  if (!info) {
    return oauthErrorResponse("invalid_token", "Usuário indisponível ou bloqueado.", 401, {
      ...corsHeaders,
      "WWW-Authenticate": 'Bearer error="invalid_token"',
    });
  }

  const scopes = parseScopes(
    typeof verified.payload.scope === "string" ? verified.payload.scope : "openid",
  );
  const body: Record<string, unknown> = { sub: info.sub };
  if (scopes.includes("email") && info.email) {
    body.email = info.email;
    body.email_verified = info.email_verified;
  }
  if (scopes.includes("profile")) {
    body.profile = info.profile;
  }

  return jsonResponse(body, 200, {
    ...corsHeaders,
    "Cache-Control": "no-store",
    Pragma: "no-cache",
  });
}

/**
 * `POST /t/<slug>/revoke` (RFC 7009).
 * Revoga refresh token (e toda a sua família). Sempre retorna 200 para tokens desconhecidos.
 */
export async function handleRevoke(
  ctx: ActionCtx,
  slug: string,
  request: Request,
): Promise<Response> {
  const origin = request.headers.get("origin");
  let corsHeaders = buildStrictCorsHeaders(origin, false);

  const tenant = await ctx.runQuery(internal.tenants.getBySlug, { slug });
  if (!tenant) {
    return oauthErrorResponse(
      "invalid_request",
      `Tenant "${slug}" não encontrado.`,
      404,
      corsHeaders,
    );
  }

  const form = new URLSearchParams(await request.text());
  const token = form.get("token") ?? "";
  if (!token) {
    return oauthErrorResponse("invalid_request", "token é obrigatório.", 400, corsHeaders);
  }

  const creds = extractClientCredentials(request, form);
  let clientDocId: Id<"clients"> | undefined;

  if (creds) {
    const resolved = await ctx.runQuery(internal.oidc.store.getTenantAndClient, {
      slug,
      clientId: creds.clientId,
    });
    if (resolved?.client) {
      if (!resolved.client.disabled) {
        corsHeaders = buildStrictCorsHeaders(
          origin,
          isOriginAllowed(origin, resolveClientWebOrigins(resolved.client)),
        );
      }
      if (resolved.client.type === "confidential") {
        if (
          !creds.clientSecret ||
          !resolved.client.secretHash ||
          !(await verifyClientSecret(creds.clientSecret, resolved.client.secretHash))
        ) {
          return oauthErrorResponse(
            "invalid_client",
            "Segredo do client inválido.",
            401,
            corsHeaders,
          );
        }
      }
      clientDocId = resolved.client._id;
    }
  }

  const tokenHash = await hashOpaqueToken(token);
  await ctx.runMutation(internal.oidc.store.revokeRefreshTokenByHash, {
    tokenHash,
    tenantId: tenant._id,
    clientDocId,
  });

  return new Response(null, {
    status: 200,
    headers: { ...corsHeaders, "Cache-Control": "no-store", Pragma: "no-cache" },
  });
}

/**
 * `GET` / `POST /t/<slug>/logout` (OIDC RP-Initiated Logout 1.0).
 * Valida `post_logout_redirect_uri` contra a lista do client (nunca faz open redirect),
 * encerra a sessão SSO (`gk_sso`), revoga refresh tokens e limpa o cookie.
 */
export async function handleLogout(
  ctx: ActionCtx,
  slug: string,
  request: Request,
): Promise<Response> {
  const tenant = await ctx.runQuery(internal.tenants.getBySlug, { slug });
  if (!tenant) {
    return oauthErrorResponse("invalid_request", `Tenant "${slug}" não encontrado.`, 404);
  }

  const params =
    request.method.toUpperCase() === "POST"
      ? new URLSearchParams(await request.text())
      : new URL(request.url).searchParams;

  const idTokenHint = params.get("id_token_hint") ?? undefined;
  let clientId = params.get("client_id") ?? undefined;
  const postLogoutRedirectUri = params.get("post_logout_redirect_uri") ?? undefined;
  const state = params.get("state") ?? undefined;

  let hintUserId: Id<"users"> | undefined;

  if (idTokenHint) {
    try {
      const decoded = decodeJwt(idTokenHint);
      if (!clientId && typeof decoded.aud === "string") {
        clientId = decoded.aud;
      }
      if (clientId) {
        const verified = await verifyJwt(ctx, idTokenHint, {
          issuer: tenantIssuer(tenant.slug),
          audience: clientId,
        });
        if (verified.valid && verified.payload.sub) {
          hintUserId = verified.payload.sub as Id<"users">;
        }
      }
    } catch {
      // id_token_hint malformado: ignora hint mas valida post_logout_redirect_uri normalmente
    }
  }

  const origin = request.headers.get("origin");
  let corsHeaders = buildStrictCorsHeaders(origin, false);

  let clientDocId: Id<"clients"> | undefined;
  if (clientId) {
    const resolved = await ctx.runQuery(internal.oidc.store.getTenantAndClient, {
      slug,
      clientId,
    });
    if (resolved?.client) {
      clientDocId = resolved.client._id;
      if (!resolved.client.disabled) {
        corsHeaders = buildStrictCorsHeaders(
          origin,
          isOriginAllowed(origin, resolveClientWebOrigins(resolved.client)),
        );
      }
      if (postLogoutRedirectUri) {
        if (!matchRedirectUri(postLogoutRedirectUri, resolved.client.postLogoutRedirectUris)) {
          return oauthErrorResponse(
            "invalid_request",
            "post_logout_redirect_uri não autorizado para este client.",
            400,
            corsHeaders,
          );
        }
      }
    } else if (postLogoutRedirectUri) {
      return oauthErrorResponse(
        "invalid_request",
        "Client inválido para post_logout_redirect_uri.",
        400,
        corsHeaders,
      );
    }
  } else if (postLogoutRedirectUri) {
    return oauthErrorResponse(
      "invalid_request",
      "Informe client_id ou id_token_hint ao usar post_logout_redirect_uri.",
      400,
      corsHeaders,
    );
  }

  const ssoCookie = readCookie(request, SSO_COOKIE_NAME);
  const ssoTokenHash = ssoCookie ? await hashOpaqueToken(ssoCookie) : undefined;

  await ctx.runMutation(internal.oidc.store.logoutSession, {
    ssoTokenHash,
    tenantId: tenant._id,
    clientDocId,
    hintUserId,
  });

  const clearCookie = `${SSO_COOKIE_NAME}=; Path=/t/${encodeURIComponent(tenant.slug)}; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;

  if (postLogoutRedirectUri) {
    const target = new URL(postLogoutRedirectUri);
    if (state) target.searchParams.set("state", state);
    return redirectResponse(target.toString(), { ...corsHeaders, "Set-Cookie": clearCookie });
  }

  return redirectResponse(
    `${getSpaBaseUrl()}/login?logged_out=1&tenant=${encodeURIComponent(tenant.slug)}`,
    { ...corsHeaders, "Set-Cookie": clearCookie },
  );
}

function isAllowedSessionRedirectUrl(
  redirectUrl: string,
  redirectUris: readonly string[],
): boolean {
  let parsed: URL;
  try {
    parsed = new URL(redirectUrl);
  } catch {
    return false;
  }
  if (parsed.hash) return false;

  const withoutQuery = `${parsed.origin}${parsed.pathname}`;
  if (matchRedirectUri(withoutQuery, redirectUris)) return true;

  const strippedOAuth = new URL(redirectUrl);
  for (const key of ["code", "state", "error", "error_description"]) {
    strippedOAuth.searchParams.delete(key);
  }
  return matchRedirectUri(strippedOAuth.toString(), redirectUris);
}

/**
 * `POST /t/<slug>/session`
 * Recebe `ssoToken` e `redirectUrl` via form POST da SPA, valida ambos e grava
 * o cookie `gk_sso` (`HttpOnly; Secure; SameSite=Lax; Path=/t/<slug>`) com 303.
 */
export async function handleCreateSsoSession(
  ctx: ActionCtx,
  slug: string,
  request: Request,
): Promise<Response> {
  const contentType = request.headers.get("content-type")?.toLowerCase() ?? "";
  let ssoToken = "";
  let redirectUrl = "";

  if (contentType.includes("application/json")) {
    try {
      const body = (await request.json()) as { ssoToken?: unknown; redirectUrl?: unknown };
      if (typeof body.ssoToken === "string") ssoToken = body.ssoToken.trim();
      if (typeof body.redirectUrl === "string") redirectUrl = body.redirectUrl.trim();
    } catch {
      return oauthErrorResponse("invalid_request", "Corpo JSON inválido.", 400);
    }
  } else {
    const form = new URLSearchParams(await request.text());
    ssoToken = (form.get("ssoToken") ?? "").trim();
    redirectUrl = (form.get("redirectUrl") ?? "").trim();
  }

  if (!ssoToken) {
    return oauthErrorResponse("invalid_grant", "ssoToken é obrigatório.", 401);
  }
  if (!redirectUrl) {
    return oauthErrorResponse("invalid_request", "redirectUrl é obrigatório.", 400);
  }

  const ssoTokenHash = await hashOpaqueToken(ssoToken);
  const check = await ctx.runQuery(internal.oidc.store.validateSsoForSessionCookie, {
    slug,
    ssoTokenHash,
  });

  if (check.status === "tenant_not_found") {
    return oauthErrorResponse("invalid_request", `Tenant "${slug}" não encontrado.`, 404);
  }
  if (check.status === "invalid_sso") {
    return oauthErrorResponse("invalid_grant", "Sessão SSO inválida ou expirada.", 401);
  }
  if (!isAllowedSessionRedirectUrl(redirectUrl, check.redirectUris)) {
    return oauthErrorResponse(
      "invalid_request",
      "redirectUrl não autorizado para este tenant.",
      400,
    );
  }

  const cookiePath = `/t/${encodeURIComponent(check.tenantSlug)}`;
  const cookieValue = `${SSO_COOKIE_NAME}=${encodeURIComponent(ssoToken)}; HttpOnly; Secure; SameSite=Lax; Path=${cookiePath}; Max-Age=${check.maxAge}`;

  return new Response(null, {
    status: 303,
    headers: {
      Location: redirectUrl,
      "Set-Cookie": cookieValue,
      "Cache-Control": "no-store",
      Pragma: "no-cache",
    },
  });
}
