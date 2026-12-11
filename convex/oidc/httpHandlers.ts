import { internal } from "../_generated/api";
import type { ActionCtx } from "../_generated/server";
import { buildDiscoveryDocument, getSpaBaseUrl } from "./config";
import { handleDelegatedUserRequest } from "../delegatedHttp";
import { handleManagementRequest } from "../management/router";
import { buildStrictCorsHeaders } from "./cors";
import {
  appDisplayName,
  buildDeniedReturnUrl,
  CONSENT_REQUIRED_DESCRIPTION,
  LOGIN_REQUIRED_DESCRIPTION,
} from "./denial";
import { matchRedirectUri } from "./redirect";
import { parseScopes } from "./store";
import {
  handleCreateSsoSession,
  handleLogout,
  handleRevoke,
  handleUserInfo,
} from "./sessionHandlers";
import { handleToken } from "./tokenHandler";
import { generateOpaqueToken, hashOpaqueToken } from "./tokens";

export const SSO_COOKIE_NAME = "gk_sso";

export const PUBLIC_CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type",
};

export function jsonResponse(
  body: unknown,
  status = 200,
  extraHeaders: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...extraHeaders,
    },
  });
}

export function oauthErrorResponse(
  error: string,
  errorDescription: string,
  status = 400,
  extraHeaders: Record<string, string> = {},
): Response {
  return jsonResponse({ error, error_description: errorDescription }, status, {
    "Cache-Control": "no-store",
    Pragma: "no-cache",
    ...extraHeaders,
  });
}

export function redirectResponse(
  location: string,
  extraHeaders: Record<string, string> = {},
): Response {
  return new Response(null, {
    status: 302,
    headers: {
      Location: location,
      "Cache-Control": "no-store",
      Pragma: "no-cache",
      ...extraHeaders,
    },
  });
}

function redirectWithParams(baseUri: string, params: Record<string, string | undefined>): Response {
  const url = new URL(baseUri);
  for (const [k, val] of Object.entries(params)) {
    if (val !== undefined) url.searchParams.set(k, val);
  }
  return redirectResponse(url.toString());
}

export function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get("cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (key === name) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return null;
}

/**
 * Extrai `{ slug, subpath }` de um pathname sob `/t/<slug>/<subpath>`.
 */
export function parseTenantRoute(pathname: string): { slug: string; subpath: string } | null {
  if (!pathname.startsWith("/t/")) return null;
  const rest = pathname.slice("/t/".length);
  const slash = rest.indexOf("/");
  if (slash <= 0) return null;
  const slug = rest.slice(0, slash);
  const subpath = rest.slice(slash + 1).replace(/\/+$/, "");
  if (!slug || !subpath) return null;
  return { slug, subpath };
}

export async function handleDiscovery(ctx: ActionCtx, slug: string): Promise<Response> {
  const tenant = await ctx.runQuery(internal.tenants.getBySlug, { slug });
  if (!tenant) {
    return oauthErrorResponse("invalid_request", `Tenant "${slug}" não encontrado.`, 404);
  }
  return jsonResponse(buildDiscoveryDocument(tenant.slug), 200, {
    ...PUBLIC_CORS_HEADERS,
    "Cache-Control": "public, max-age=300",
  });
}

export async function handleJwks(ctx: ActionCtx, slug: string): Promise<Response> {
  const tenant = await ctx.runQuery(internal.tenants.getBySlug, { slug });
  if (!tenant) {
    return oauthErrorResponse("invalid_request", `Tenant "${slug}" não encontrado.`, 404);
  }
  const jwks = await ctx.runQuery(internal.keyring.store.jwks, {});
  return jsonResponse(jwks, 200, {
    ...PUBLIC_CORS_HEADERS,
    "Cache-Control": "public, max-age=300",
  });
}

export async function handleAuthorize(
  ctx: ActionCtx,
  slug: string,
  request: Request,
): Promise<Response> {
  const url = new URL(request.url);
  const q = url.searchParams;
  const clientId = q.get("client_id") ?? "";
  const redirectUri = q.get("redirect_uri") ?? "";
  const responseType = q.get("response_type") ?? "";
  const scopeRaw = q.get("scope") ?? "openid";
  const state = q.get("state") ?? undefined;
  const nonce = q.get("nonce") ?? undefined;
  const codeChallenge = q.get("code_challenge") ?? undefined;
  const codeChallengeMethod = q.get("code_challenge_method") ?? undefined;
  const prompt = q.get("prompt") ?? undefined;

  if (!clientId || !redirectUri) {
    return oauthErrorResponse("invalid_request", "client_id e redirect_uri são obrigatórios.");
  }

  const resolved = await ctx.runQuery(internal.oidc.store.getTenantAndClient, {
    slug,
    clientId,
  });
  if (!resolved) {
    return oauthErrorResponse("invalid_request", `Tenant "${slug}" não encontrado.`, 404);
  }
  if (resolved.client?.disabled) {
    // Navegador da pessoa: tela do GateKey em vez de JSON cru.
    return redirectResponse(
      `${getSpaBaseUrl()}/erro?code=client_invalido&tenant=${encodeURIComponent(slug)}`,
    );
  }
  if (!resolved.client || !resolved.session) {
    return oauthErrorResponse("invalid_request", "Client inválido ou desativado.", 400);
  }

  const { tenant, client, session } = resolved;

  // Validação estrita de redirect_uri ANTES de qualquer redirecionamento (previne open redirect)
  if (!matchRedirectUri(redirectUri, client.redirectUris)) {
    return oauthErrorResponse(
      "invalid_request",
      "redirect_uri não autorizado para este client.",
      400,
    );
  }

  // A partir daqui, redirect_uri é confiável: erros de protocolo voltam ao client
  if (responseType !== "code") {
    return redirectWithParams(redirectUri, {
      error: "unsupported_response_type",
      error_description: "Apenas response_type=code é suportado.",
      state,
    });
  }

  if (client.type === "public") {
    if (!codeChallenge || codeChallengeMethod !== "S256") {
      return redirectWithParams(redirectUri, {
        error: "invalid_request",
        error_description:
          "PKCE com code_challenge_method=S256 é obrigatório para clients públicos.",
        state,
      });
    }
  } else if (codeChallenge && codeChallengeMethod !== "S256") {
    return redirectWithParams(redirectUri, {
      error: "invalid_request",
      error_description: "Apenas code_challenge_method=S256 é suportado.",
      state,
    });
  }

  const normalizedScopes = parseScopes(scopeRaw);
  const scope = normalizedScopes.length > 0 ? normalizedScopes.join(" ") : "openid";
  const validatedMethod = codeChallenge ? ("S256" as const) : undefined;

  // Verifica sessão SSO via cookie HttpOnly `gk_sso`
  const ssoCookie = readCookie(request, SSO_COOKIE_NAME);
  if (ssoCookie && prompt !== "login") {
    const ssoTokenHash = await hashOpaqueToken(ssoCookie);
    const sso = await ctx.runQuery(internal.oidc.store.validateSsoForAuthorize, {
      ssoTokenHash,
      tenantId: tenant._id,
      clientDocId: client._id,
      requestedScopes: parseScopes(scope),
    });

    if (sso) {
      if (sso.hasConsent && prompt !== "consent") {
        const code = generateOpaqueToken(32);
        const codeHash = await hashOpaqueToken(code);
        const issued = await ctx.runMutation(internal.oidc.store.issueCodeFromSso, {
          ssoId: sso.ssoId,
          codeHash,
          tenantId: tenant._id,
          clientDocId: client._id,
          userId: sso.userId,
          sessionId: sso.sessionId,
          redirectUri,
          scope,
          nonce,
          codeChallenge,
          codeChallengeMethod: validatedMethod,
          authTime: sso.authTime,
          ssoIdleSec: session.ssoIdleSec,
        });
        if (issued.ok) {
          return redirectWithParams(redirectUri, { code, state });
        }
        if (issued.status === "pending") {
          return redirectResponse(
            `${getSpaBaseUrl()}/t/${encodeURIComponent(tenant.slug)}/acesso-pendente`,
          );
        }
        if (issued.status === "denied") {
          const appName = appDisplayName(client);
          if (prompt === "none") {
            // Checagem silenciosa do app: devolve o erro para ele tratar.
            return redirectResponse(
              buildDeniedReturnUrl(redirectUri, state, issued.reason, appName),
            );
          }
          // Login interativo: mostra a tela do GateKey com o motivo e o botão de voltar ao app.
          const deniedId = generateOpaqueToken(24);
          await ctx.runMutation(internal.oidc.store.createDeniedAuthRequest, {
            requestId: deniedId,
            tenantId: tenant._id,
            tenantSlug: tenant.slug,
            clientDocId: client._id,
            clientId: client.clientId,
            redirectUri,
            scope,
            state,
            deniedReason: issued.reason,
          });
          return redirectResponse(
            `${getSpaBaseUrl()}/erro?auth_request=${encodeURIComponent(deniedId)}&tenant=${encodeURIComponent(tenant.slug)}`,
          );
        }
      } else {
        if (prompt === "none") {
          return redirectWithParams(redirectUri, {
            error: "consent_required",
            error_description: CONSENT_REQUIRED_DESCRIPTION,
            state,
          });
        }
        const requestId = generateOpaqueToken(24);
        await ctx.runMutation(internal.oidc.store.createAuthRequest, {
          requestId,
          tenantId: tenant._id,
          tenantSlug: tenant.slug,
          clientDocId: client._id,
          clientId: client.clientId,
          redirectUri,
          scope,
          state,
          nonce,
          codeChallenge,
          codeChallengeMethod: validatedMethod,
          prompt,
        });
        const spaConsent = `${getSpaBaseUrl()}/consent?auth_request=${encodeURIComponent(requestId)}&tenant=${encodeURIComponent(tenant.slug)}`;
        return redirectResponse(spaConsent);
      }
    }
  }

  if (prompt === "none") {
    return redirectWithParams(redirectUri, {
      error: "login_required",
      error_description: LOGIN_REQUIRED_DESCRIPTION,
      state,
    });
  }

  const requestId = generateOpaqueToken(24);
  await ctx.runMutation(internal.oidc.store.createAuthRequest, {
    requestId,
    tenantId: tenant._id,
    tenantSlug: tenant.slug,
    clientDocId: client._id,
    clientId: client.clientId,
    redirectUri,
    scope,
    state,
    nonce,
    codeChallenge,
    codeChallengeMethod: validatedMethod,
    prompt,
  });

  const spaLogin = `${getSpaBaseUrl()}/login?auth_request=${encodeURIComponent(requestId)}&tenant=${encodeURIComponent(tenant.slug)}`;
  return redirectResponse(spaLogin);
}

export async function dispatchOidcRequest(ctx: ActionCtx, request: Request): Promise<Response> {
  const url = new URL(request.url);
  const parsed = parseTenantRoute(url.pathname);
  if (!parsed) {
    return oauthErrorResponse("invalid_request", "Rota OIDC inválida.", 404);
  }

  const { slug, subpath } = parsed;
  const method = request.method.toUpperCase();

  // Management API (T12): /t/<slug>/api/v1/... (server-to-server, sem CORS).
  if (subpath === "api/v1" || subpath.startsWith("api/v1/")) {
    if (method === "OPTIONS") return new Response(null, { status: 204 });
    return await handleManagementRequest(ctx, slug, request, subpath.slice("api/v1/".length));
  }

  // Gestão delegada autenticada pelo usuário: /t/<slug>/api/user-management/...
  if (subpath === "api/user-management" || subpath.startsWith("api/user-management/")) {
    return await handleDelegatedUserRequest(
      ctx,
      slug,
      request,
      subpath.slice("api/user-management".length),
    );
  }

  if (method === "OPTIONS") {
    if (
      subpath === ".well-known/openid-configuration" ||
      subpath === "jwks" ||
      subpath === ".well-known/jwks.json"
    ) {
      return new Response(null, { status: 204, headers: PUBLIC_CORS_HEADERS });
    }
    const origin = request.headers.get("origin");
    const allowed = origin
      ? await ctx.runQuery(internal.oidc.store.isTenantOriginAllowed, { slug, origin })
      : false;
    return new Response(null, {
      status: 204,
      headers: buildStrictCorsHeaders(origin, allowed),
    });
  }

  if (method === "GET" && subpath === ".well-known/openid-configuration") {
    return await handleDiscovery(ctx, slug);
  }
  if (method === "GET" && (subpath === "jwks" || subpath === ".well-known/jwks.json")) {
    return await handleJwks(ctx, slug);
  }
  if (method === "GET" && subpath === "authorize") {
    return await handleAuthorize(ctx, slug, request);
  }
  if (method === "POST" && subpath === "token") {
    return await handleToken(ctx, slug, request);
  }
  if ((method === "GET" || method === "POST") && subpath === "userinfo") {
    return await handleUserInfo(ctx, slug, request);
  }
  if (method === "POST" && subpath === "revoke") {
    return await handleRevoke(ctx, slug, request);
  }
  if ((method === "GET" || method === "POST") && subpath === "logout") {
    return await handleLogout(ctx, slug, request);
  }
  if (method === "POST" && subpath === "session") {
    return await handleCreateSsoSession(ctx, slug, request);
  }

  return oauthErrorResponse("invalid_request", `Endpoint OIDC não encontrado: /${subpath}`, 404);
}
