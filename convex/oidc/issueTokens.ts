// Emissão do access token e do id_token de usuário (authorization_code e refresh_token),
// com os mappers do client e o limite de tamanho (docs/token.md).

import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { ActionCtx } from "../_generated/server";
import { signJwt } from "../keyring/actions";
import {
  buildAccessClaims,
  buildIdTokenClaims,
  type AccessClaimsLevel,
  type BuildClaimsInput,
} from "./claims";
import { parseScopes } from "./store";
import { generateJti } from "./tokens";

/** Tamanho máximo do JWT assinado (bytes). Acima disso, sai sem os blocos opcionais. */
export const TOKEN_SIZE_LIMIT_BYTES = 8192;

const REDUCED_LEVELS: AccessClaimsLevel[] = ["reduced", "minimal"];

export type IssueUserTokensArgs = {
  issuer: string;
  client: Doc<"clients">;
  ttlSeconds: number;
  userId: Id<"users">;
  scope: string;
  /** Claims de protocolo do id_token (`auth_time`, `nonce`). */
  idTokenProtocolClaims?: Record<string, unknown>;
};

type SignedSize = { token: string; size: number };

const byteLength = (token: string) => new TextEncoder().encode(token).length;

export async function issueUserTokens(
  ctx: ActionCtx,
  args: IssueUserTokensArgs,
): Promise<{ accessToken: string; idToken?: string }> {
  const { issuer, client, ttlSeconds, userId, scope } = args;
  const user = await ctx.runQuery(internal.oidc.store.getUserTokenContext, {
    userId,
    clientDocId: client._id,
  });
  const input: BuildClaimsInput = { user, clientId: client.clientId, mappers: client.mappers };

  const sign = async (typ: string, payload: Record<string, unknown>): Promise<SignedSize> => {
    const { token } = await signJwt(ctx, {
      issuer,
      audience: client.clientId,
      subject: userId,
      ttlSeconds,
      typ,
      payload,
    });
    return { token, size: byteLength(token) };
  };

  const recordTruncated = (token: "access_token" | "id_token", size: number, level: string) =>
    ctx.runMutation(internal.audit.record, {
      actor: { type: "system" },
      action: "oidc.token_truncated",
      target: { type: "user", id: userId },
      tenantId: client.tenantId,
      clientId: client._id,
      details: { token, size, limit: TOKEN_SIZE_LIMIT_BYTES, level },
    });

  const accessPayload = (level: AccessClaimsLevel) => ({
    jti: generateJti(),
    scope,
    ...buildAccessClaims(input, level),
  });
  let access = await sign("at+jwt", accessPayload("full"));
  if (access.size > TOKEN_SIZE_LIMIT_BYTES) {
    const fullSize = access.size;
    let level: AccessClaimsLevel = "full";
    for (level of REDUCED_LEVELS) {
      access = await sign("at+jwt", accessPayload(level));
      if (access.size <= TOKEN_SIZE_LIMIT_BYTES) break;
    }
    await recordTruncated("access_token", fullSize, level);
  }

  const scopes = parseScopes(scope);
  if (!scopes.includes("openid")) return { accessToken: access.token };

  const protocol = args.idTokenProtocolClaims ?? {};
  let id = await sign("JWT", { ...buildIdTokenClaims(input, scopes), ...protocol });
  if (id.size > TOKEN_SIZE_LIMIT_BYTES) {
    const fullSize = id.size;
    id = await sign("JWT", {
      ...buildIdTokenClaims(input, scopes, false),
      ...protocol,
      gk_truncated: true,
    });
    await recordTruncated("id_token", fullSize, "reduced");
  }
  return { accessToken: access.token, idToken: id.token };
}
