import { decodeJwt } from "jose";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { ActionCtx } from "../_generated/server";
import { verifyJwt } from "../keyring/actions";
import { verifyClientSecret } from "../lib/clientSecret";
import { buildUserInfoClaims } from "./claims";
import { getIssuerBaseUrl, getSpaBaseUrl, tenantIssuer } from "./config";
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
  const body: Record<string, unknown> = {
    sub: info.sub,
    ...buildUserInfoClaims(
      { user: info.user, clientId: resolved.client.clientId, mappers: resolved.client.mappers },
      scopes,
    ),
  };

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

const HANDOFF_BINDING_COOKIE_HOST = "__Host-gk_handoff";
const HANDOFF_BINDING_COOKIE_DEV = "gk_handoff";

function isLocalHttpSpa(): boolean {
  try {
    const url = new URL(getSpaBaseUrl());
    return (
      url.protocol === "http:" && (url.hostname === "localhost" || url.hostname === "127.0.0.1")
    );
  } catch {
    return false;
  }
}

function isSameOriginSsoPost(request: Request): boolean {
  const secFetchSite = request.headers.get("sec-fetch-site")?.trim().toLowerCase();
  if (secFetchSite && secFetchSite !== "same-origin") {
    return false;
  }
  const origin = request.headers.get("origin")?.trim();
  if (!origin) return false;

  const allowedOrigins = new Set<string>();
  try {
    allowedOrigins.add(new URL(getSpaBaseUrl()).origin);
  } catch {
    // ignore invalid config
  }
  try {
    allowedOrigins.add(new URL(getIssuerBaseUrl()).origin);
  } catch {
    // ignore invalid config
  }
  return allowedOrigins.has(origin);
}

/**
 * `POST /t/<slug>/session`
 * Recebe `handoffCode` via form POST same-origin da SPA, valida `Origin` / `Sec-Fetch-Site`
 * e o cookie de vínculo do navegador (`__Host-gk_handoff`), consome o handoff numa mutation
 * (uso único, 60s), grava o cookie `gk_sso` (`HttpOnly; Secure; SameSite=Lax; Path=/t/<slug>`)
 * e redireciona (303) para o `redirectUrl` registrado no backend.
 */
export async function handleCreateSsoSession(
  ctx: ActionCtx,
  slug: string,
  request: Request,
): Promise<Response> {
  if (!isSameOriginSsoPost(request)) {
    return oauthErrorResponse(
      "invalid_request",
      "Origem inválida para criação de sessão SSO.",
      403,
    );
  }

  const hostCookie = readCookie(request, HANDOFF_BINDING_COOKIE_HOST);
  const devCookie = isLocalHttpSpa() ? readCookie(request, HANDOFF_BINDING_COOKIE_DEV) : null;
  const browserBinding = (hostCookie ?? devCookie ?? "").trim();
  if (!browserBinding) {
    return oauthErrorResponse(
      "invalid_grant",
      "Vínculo de navegador ausente ou inválido para a sessão SSO.",
      401,
    );
  }

  const contentType = request.headers.get("content-type")?.toLowerCase() ?? "";
  let handoffCode = "";

  if (contentType.includes("application/json")) {
    try {
      const body = (await request.json()) as { handoffCode?: unknown };
      if (typeof body.handoffCode === "string") handoffCode = body.handoffCode.trim();
    } catch {
      return oauthErrorResponse("invalid_request", "Corpo JSON inválido.", 400);
    }
  } else {
    const form = new URLSearchParams(await request.text());
    handoffCode = (form.get("handoffCode") ?? "").trim();
  }

  if (!handoffCode) {
    return oauthErrorResponse("invalid_grant", "handoffCode é obrigatório.", 401);
  }

  const [codeHash, browserBindingHash] = await Promise.all([
    hashOpaqueToken(handoffCode),
    hashOpaqueToken(browserBinding),
  ]);
  const result = await ctx.runMutation(internal.oidc.store.consumeSessionHandoff, {
    slug,
    codeHash,
    browserBindingHash,
  });

  if (result.status === "tenant_not_found") {
    return oauthErrorResponse("invalid_request", `Tenant "${slug}" não encontrado.`, 404);
  }
  if (result.status !== "ok") {
    return oauthErrorResponse("invalid_grant", "Código de sessão inválido ou expirado.", 401);
  }

  const cookiePath = `/t/${encodeURIComponent(result.tenantSlug)}`;
  const cookieValue = `${SSO_COOKIE_NAME}=${encodeURIComponent(result.ssoToken)}; HttpOnly; Secure; SameSite=Lax; Path=${cookiePath}; Max-Age=${result.maxAge}`;
  const clearBindingCookie = hostCookie
    ? `${HANDOFF_BINDING_COOKIE_HOST}=; Path=/; Secure; SameSite=Lax; Max-Age=0`
    : `${HANDOFF_BINDING_COOKIE_DEV}=; Path=/; SameSite=Lax; Max-Age=0`;

  const headers = new Headers({
    Location: result.redirectUrl,
    "Cache-Control": "no-store",
    Pragma: "no-cache",
  });
  headers.append("Set-Cookie", cookieValue);
  headers.append("Set-Cookie", clearBindingCookie);

  return new Response(null, {
    status: 303,
    headers,
  });
}
