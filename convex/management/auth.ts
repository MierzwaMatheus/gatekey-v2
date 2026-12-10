import { decodeJwt } from "jose";
import { internal } from "../_generated/api";
import type { Doc } from "../_generated/dataModel";
import type { ActionCtx } from "../_generated/server";
import { verifyJwt } from "../keyring/actions";
import { isManagementScope, type ManagementScope } from "../lib/managementScopes";
import { tenantIssuer } from "../oidc/config";
import { enforceRateLimit } from "../rateLimit";
import { apiError, errorResponse } from "./response";

export type ManagementAuth = {
  tenant: Doc<"tenants">;
  client: Doc<"clients">;
  /** Escopos do token que o client ainda tem permissão de usar. */
  scopes: Set<ManagementScope>;
};

const WWW_AUTH = 'Bearer realm="gatekey-management"';
const unauthorized = (message: string) =>
  apiError(401, "unauthorized", message, { "WWW-Authenticate": WWW_AUTH });

/**
 * Autentica a chamada: Bearer = access token do `client_credentials` do tenant da URL.
 * Confere assinatura (chaveiro), `iss` do tenant, `aud` = client do tenant, `exp`, tipo do token
 * (client, nunca usuário) e aplica o rate limit `management_api.client`.
 */
export async function authenticate(
  ctx: ActionCtx,
  slug: string,
  request: Request,
): Promise<ManagementAuth | Response> {
  const header = request.headers.get("authorization");
  if (!header || !/^bearer\s+\S+/i.test(header)) {
    return unauthorized("Envie o access token no cabeçalho Authorization: Bearer.");
  }
  const token = header.replace(/^bearer\s+/i, "").trim();

  let aud: string | undefined;
  try {
    const decoded = decodeJwt(token);
    aud = typeof decoded.aud === "string" ? decoded.aud : decoded.aud?.[0];
  } catch {
    return unauthorized("Token malformado.");
  }
  if (!aud) return unauthorized("Token sem audience.");

  const resolved = await ctx.runQuery(internal.oidc.store.getTenantAndClient, {
    slug,
    clientId: aud,
  });
  if (!resolved) return apiError(404, "not_found", `Tenant "${slug}" não encontrado.`);
  const { tenant, client } = resolved;
  // client nulo = o `aud` não é um client deste tenant (token de outro tenant ou inexistente).
  if (!client || client.disabled) return unauthorized("Token inválido para este tenant.");

  const verified = await verifyJwt(ctx, token, {
    issuer: tenantIssuer(tenant.slug),
    audience: client.clientId,
  });
  if (!verified.valid) return unauthorized("Token inválido ou expirado.");

  const payload = verified.payload;
  if (payload.client_credentials !== true || payload.sub !== client.clientId) {
    return apiError(
      403,
      "forbidden",
      "A Management API aceita só token de client (client_credentials), não de usuário.",
    );
  }
  // App público só entra com credencial de servidor ativa (tirar a credencial corta o acesso).
  if (client.type !== "confidential" && !client.serverSecretHash) {
    return unauthorized("Token inválido para este client.");
  }

  try {
    await enforceRateLimit(ctx, "management_api.client", client.clientId, {
      tenantId: tenant._id,
      clientId: client._id,
    });
  } catch (err) {
    return errorResponse(err);
  }

  // Vale o que o token traz E o que o client ainda pode: tirar a permissão corta na hora.
  const allowed = new Set(client.managementScopes ?? []);
  const scopes = new Set<ManagementScope>(
    (typeof payload.scope === "string" ? payload.scope.split(/\s+/) : [])
      .filter(isManagementScope)
      .filter((s) => allowed.has(s)),
  );
  return { tenant, client, scopes };
}
