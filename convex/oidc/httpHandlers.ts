import { internal } from "../_generated/api";
import type { ActionCtx } from "../_generated/server";
import { buildDiscoveryDocument } from "./config";

export const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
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
      ...CORS_HEADERS,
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
  return jsonResponse(
    { error, error_description: errorDescription },
    status,
    { "Cache-Control": "no-store", Pragma: "no-cache", ...extraHeaders },
  );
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
    "Cache-Control": "public, max-age=300",
  });
}

export async function dispatchOidcRequest(ctx: ActionCtx, request: Request): Promise<Response> {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  const url = new URL(request.url);
  const parsed = parseTenantRoute(url.pathname);
  if (!parsed) {
    return oauthErrorResponse("invalid_request", "Rota OIDC inválida.", 404);
  }

  const { slug, subpath } = parsed;
  const method = request.method.toUpperCase();

  if (method === "GET" && subpath === ".well-known/openid-configuration") {
    return await handleDiscovery(ctx, slug);
  }
  if (method === "GET" && (subpath === "jwks" || subpath === ".well-known/jwks.json")) {
    return await handleJwks(ctx, slug);
  }

  return oauthErrorResponse("invalid_request", `Endpoint OIDC não encontrado: /${subpath}`, 404);
}
