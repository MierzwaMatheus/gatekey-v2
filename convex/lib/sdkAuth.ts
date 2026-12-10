// Autenticação das funções públicas do SDK (T15): o app manda o access token que o GateKey emitiu
// para ele como argumento (`token`), no padrão "token por args" do `packages/user-prefs`.
//
// Por que não `auth.config.ts`: os tenants são criados em tempo de execução (o `auth.config.ts` é
// estático e exigiria redeploy por tenant/client), o `applicationID` é um por entrada (um por
// client) e a identidade do Convex não expõe o `aud`, então sem ele não haveria como saber de qual
// client veio o token. Aqui a assinatura é conferida contra o próprio chaveiro (sem buscar JWKS),
// o `iss` tem de ser o do tenant do client do `aud` e o client sai do token, nunca dos argumentos.
// Ver docs/sdk.md ("Preferências, novidades e notificações").
import { decodeJwt, decodeProtectedHeader } from "jose";
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { verifyWithPublicKeys } from "../keyring/crypto";
import { loadVerificationKeys } from "../keyring/store";
import { getIssuerBaseUrl, tenantIssuer } from "../oidc/config";
import { isUserBlocked } from "../oidc/store";
import { fail } from "./errors";

export type SdkAuth = {
  tenant: Doc<"tenants">;
  client: Doc<"clients">;
  userId: Id<"users">;
  /** Grants do usuário NESTE client (público de notificações e novidades). */
  grants: Doc<"grants">[];
};

const unauthenticated = (): never => fail("UNAUTHENTICATED", "Token inválido ou expirado.");

function slugFromIssuer(iss: unknown): string | null {
  if (typeof iss !== "string") return null;
  const prefix = `${getIssuerBaseUrl()}/t/`;
  if (!iss.startsWith(prefix)) return null;
  const slug = iss.slice(prefix.length);
  return slug && !slug.includes("/") ? slug : null;
}

export async function authenticateSdkToken(
  ctx: Pick<QueryCtx, "db">,
  token: string,
): Promise<SdkAuth> {
  let iss: unknown;
  let aud: unknown;
  let typ: unknown;
  try {
    const claims = decodeJwt(token);
    iss = claims.iss;
    aud = typeof claims.aud === "string" ? claims.aud : undefined;
    typ = decodeProtectedHeader(token).typ;
  } catch {
    return unauthenticated();
  }
  // Só access token (RFC 9068); id_token também tem `aud` = client e não serve de credencial.
  if (typ !== "at+jwt" || typeof aud !== "string") return unauthenticated();
  const slug = slugFromIssuer(iss);
  if (!slug) return unauthenticated();

  const tenant = await ctx.db
    .query("tenants")
    .withIndex("by_slug", (q) => q.eq("slug", slug))
    .unique();
  const client = await ctx.db
    .query("clients")
    .withIndex("by_clientId", (q) => q.eq("clientId", aud))
    .unique();
  if (!tenant || !client || client.tenantId !== tenant._id || client.disabled) {
    return unauthenticated();
  }

  const verified = await verifyWithPublicKeys(token, await loadVerificationKeys(ctx), {
    issuer: tenantIssuer(tenant.slug),
    audience: client.clientId,
  });
  if (!verified.valid) return unauthenticated();
  const payload = verified.payload;
  if (payload.client_credentials === true) {
    fail("FORBIDDEN", "Use o access token do usuário, não o de client_credentials.");
  }

  const userId = typeof payload.sub === "string" ? ctx.db.normalizeId("users", payload.sub) : null;
  if (!userId || !(await ctx.db.get("users", userId))) return unauthenticated();
  if (await isUserBlocked(ctx, userId, tenant._id, client._id)) {
    fail("FORBIDDEN", "Usuário bloqueado.");
  }
  // Perder o acesso ao app corta na hora (as queries são reativas aos grants).
  const grants = await ctx.db
    .query("grants")
    .withIndex("by_user_client", (q) => q.eq("userId", userId).eq("clientId", client._id))
    .collect();
  if (grants.length === 0) fail("FORBIDDEN", "Sem acesso a este app.");

  return { tenant, client, userId, grants };
}
