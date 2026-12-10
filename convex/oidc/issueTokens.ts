// Emissão do access token e do id_token de usuário (authorization_code e refresh_token).

import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { ActionCtx } from "../_generated/server";
import { signJwt } from "../keyring/actions";
import { buildAccessClaims } from "./claims";
import { parseScopes } from "./store";
import { generateJti } from "./tokens";

export type IssueUserTokensArgs = {
  issuer: string;
  client: Doc<"clients">;
  ttlSeconds: number;
  userId: Id<"users">;
  scope: string;
  /** Claims de protocolo do id_token (`auth_time`, `nonce`). */
  idTokenProtocolClaims?: Record<string, unknown>;
};

export async function issueUserTokens(
  ctx: ActionCtx,
  args: IssueUserTokensArgs,
): Promise<{ accessToken: string; idToken?: string }> {
  const { issuer, client, ttlSeconds, userId, scope } = args;
  const userCtx = await ctx.runQuery(internal.oidc.store.getUserTokenContext, {
    userId,
    clientDocId: client._id,
  });

  const accessClaims = buildAccessClaims({ user: userCtx, clientId: client.clientId });
  const accessSigned = await signJwt(ctx, {
    issuer,
    audience: client.clientId,
    subject: userId,
    ttlSeconds,
    typ: "at+jwt",
    payload: { jti: generateJti(), scope, ...accessClaims },
  });

  const scopes = parseScopes(scope);
  if (!scopes.includes("openid")) return { accessToken: accessSigned.token };

  const idPayload: Record<string, unknown> = { ...args.idTokenProtocolClaims };
  if (scopes.includes("email") && userCtx.email) {
    idPayload.email = userCtx.email;
    idPayload.email_verified = true;
  }
  const idSigned = await signJwt(ctx, {
    issuer,
    audience: client.clientId,
    subject: userId,
    ttlSeconds,
    typ: "JWT",
    payload: idPayload,
  });
  return { accessToken: accessSigned.token, idToken: idSigned.token };
}
