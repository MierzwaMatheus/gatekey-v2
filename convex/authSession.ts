import type { AuthCore } from "@convex-dev/auth/server";
import type { Auth, GenericDatabaseReader } from "convex/server";
import { v } from "convex/values";
import type { DataModel, Id } from "./_generated/dataModel";
import {
  internalMutation,
  internalQuery,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import {
  hasActiveTotp,
  initialMfaStatus,
  loadUserMfaPolicy,
  type SessionMfaStatus,
} from "./lib/mfaPolicy";
import { clearMfaLock } from "./lib/mfaLockout";
import { describeDevice } from "./lib/device";
import { fail } from "./lib/errors";
import { loadLiveSession } from "./lib/liveSession";
import { syncEmailOwners } from "./lib/userEmails";

export type GateKeyAuthMethod = "emailPassword" | "emailPasskey" | "google" | "phone";
export type MfaStatus = SessionMfaStatus;

export type AuthSessionInfo = {
  sessionId: string;
  userId: Id<"users">;
  authMethod: GateKeyAuthMethod;
  mfaStatus: MfaStatus;
  mfaPending: boolean;
  authenticatedAt: number;
  /** Sessão temporária (#31): até quando vale. Ausente = sessão normal. */
  temporaryUntil?: number;
};

/**
 * Decodifica o claim `sub` (sessionId) do access token JWT emitido pelo
 * componente `@convex-dev/auth`.
 */
export function extractSessionIdFromJwt(accessToken: string): string {
  const parts = accessToken.split(".");
  const payloadSegment = parts[1];
  if (payloadSegment === undefined) {
    throw new Error("Invalid access token format: missing payload segment.");
  }
  const base64 = payloadSegment.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=");
  const decoded = atob(padded);
  const payload = JSON.parse(decoded) as { sub?: unknown };
  if (typeof payload.sub !== "string" || payload.sub.length === 0) {
    throw new Error("Invalid access token: missing subject claim.");
  }
  return payload.sub;
}

/**
 * Política de MFA da sessão nova (T6, decisão #5):
 *
 * - Login por passkey (`emailPasskey`) SEMPRE dispensa MFA.
 * - Login por senha: vale a política mais restrita entre os tenants do usuário
 *   (membro ou com grant); super admin e `users.mfaRequired` obrigam.
 *   Com TOTP ativo → `pending` (desafio) mesmo com a política desligada
 *   (2026-12-09); obrigatório e sem TOTP →
 *   `enroll_required` (a sessão só pode cadastrar o TOTP).
 */
export async function evaluateMfaRequirement(
  db: GenericDatabaseReader<DataModel>,
  args: { userId: Id<"users">; authMethod: GateKeyAuthMethod },
): Promise<MfaStatus> {
  // Passkey já é segundo fator; o Google dispensa por decisão (#28): o app que aceita assume o risco.
  // O login pelo celular (#31) é aprovado com a passkey.
  if (args.authMethod !== "emailPassword") {
    return "not_required";
  }
  const policy = await loadUserMfaPolicy(db, args.userId);
  const hasTotp = await hasActiveTotp(db, args.userId);
  return initialMfaStatus({ authMethod: args.authMethod, policy, hasTotp });
}

type TokenBundleLike = {
  accessToken: string;
  refreshToken: string;
  refreshTokenExpiresAt: number;
  userId: string;
};

type BoundAuthHelpersLike = {
  completeSignUp: (args: { profile: unknown; authenticatedBy: object }) => Promise<TokenBundleLike>;
  completeSignIn: (args: {
    userId: string;
    profile: unknown;
    authenticatedBy: object;
  }) => Promise<TokenBundleLike>;
  signUpWithoutSession: (args: { profile: unknown }) => Promise<{ userId: string }>;
  revokeOtherSessions: () => Promise<number>;
  revokeAllSessions: (userId: string) => Promise<number>;
};

type AuthMutationDef = {
  args: unknown;
  returns?: unknown;
  handler: (ctx: MutationCtx & { convexAuth: BoundAuthHelpersLike }, args: unknown) => unknown;
};

type InternalAuthCore = AuthCore<"users"> & {
  bindMethod: (options: { name: string; createUser: unknown; onSignIn?: unknown }) => {
    authMutation: (fn: AuthMutationDef) => unknown;
  };
};

/**
 * Envolve `setupConvexAuth` para registrar o estado de sessão (`authSessionStates`)
 * na mesma transação atômica de todo sign-up ou sign-in.
 */
export function withSessionTracking(core: AuthCore<"users">): AuthCore<"users"> {
  const internalCore = core as unknown as InternalAuthCore;
  const wrapped: InternalAuthCore = {
    ...internalCore,
    bindMethod(options) {
      const builders = internalCore.bindMethod(options);
      const authMethod = options.name as GateKeyAuthMethod;
      return {
        authMutation(fn) {
          return builders.authMutation({
            ...fn,
            handler: async (ctx, args) => {
              // Trocar senha ou e-mail pede a senha atual: são as ações da conta que a
              // sessão temporária não faz (#31).
              if ("currentPassword" in (fn.args as object)) await assertPermanentSession(ctx);
              const original = ctx.convexAuth;
              const recordSession = async (accessToken: string, userIdStr: string) => {
                const userId = userIdStr as Id<"users">;
                // Cadastro confirmado: o e-mail acabou de ser verificado. Nos outros logins,
                // confere e conserta o índice de busca por e-mail.
                await syncEmailOwners(ctx, userId);
                const sessionId = extractSessionIdFromJwt(accessToken);
                const mfaStatus = await evaluateMfaRequirement(ctx.db, {
                  userId,
                  authMethod,
                });
                const { userAgent } = await ctx.meta.getRequestMetadata();
                await ctx.db.insert("authSessionStates", {
                  sessionId,
                  userId,
                  authMethod,
                  mfaStatus,
                  device: describeDevice(userAgent),
                  createdAt: Date.now(),
                });
              };

              const wrappedCtx: MutationCtx & {
                convexAuth: BoundAuthHelpersLike;
              } = {
                ...ctx,
                convexAuth: {
                  ...original,
                  completeSignUp: async (signUpArgs) => {
                    const tokens = await original.completeSignUp(signUpArgs);
                    await recordSession(tokens.accessToken, tokens.userId);
                    return tokens;
                  },
                  completeSignIn: async (signInArgs) => {
                    const tokens = await original.completeSignIn(signInArgs);
                    await recordSession(tokens.accessToken, tokens.userId);
                    return tokens;
                  },
                  // Recuperação de senha encerra todas as sessões: é a prova de dono da
                  // conta, então também tira o bloqueio do MFA.
                  revokeAllSessions: async (userIdStr) => {
                    const revoked = await original.revokeAllSessions(userIdStr);
                    const userId = userIdStr as Id<"users">;
                    await clearMfaLock(ctx, userId, {
                      actor: { type: "user", userId },
                      reason: "password_reset",
                    });
                    return revoked;
                  },
                },
              };

              const result = await fn.handler(wrappedCtx, args);
              // Troca de e-mail não passa por login: a conta é a da sessão aberta. O código do
              // link identifica as etapas que verificam um e-mail.
              if ("emailCode" in (fn.args as object)) {
                const session = await getAuthSession(ctx);
                if (session !== null) await syncEmailOwners(ctx, session.userId);
              }
              return result;
            },
          });
        },
      };
    },
  };
  return wrapped;
}

/**
 * Retorna a sessão atual (incluindo estado de MFA), ou `null` se não houver
 * sessão ativa no componente `auth`.
 */
export async function getAuthSession(ctx: {
  auth: Auth;
  db: QueryCtx["db"];
  runQuery: QueryCtx["runQuery"];
}): Promise<AuthSessionInfo | null> {
  const identity = await ctx.auth.getUserIdentity();
  if (identity === null) {
    return null;
  }
  const sessionId = identity.subject;
  const live = await loadLiveSession(ctx, sessionId);
  if (live === null) {
    return null;
  }
  const { userId, state } = live;
  const authMethod: GateKeyAuthMethod = state?.authMethod ?? "emailPassword";
  const mfaStatus: MfaStatus = state?.mfaStatus ?? "pending";
  const authenticatedAt = state?.createdAt ?? 0;

  return {
    sessionId,
    userId,
    authMethod,
    mfaStatus,
    // `enroll_required` também bloqueia: a sessão só pode cadastrar o TOTP.
    mfaPending: mfaStatus === "pending" || mfaStatus === "enroll_required",
    authenticatedAt,
    ...(state?.temporaryUntil !== undefined ? { temporaryUntil: state.temporaryUntil } : {}),
  };
}

/**
 * Recusa a sessão temporária (#31) nas ações que continuam valendo depois que ela acaba:
 * segurança da conta, promoção de administrador, chaves de app e novas conexões MCP.
 */
export async function assertPermanentSession(ctx: {
  auth: Auth;
  db: QueryCtx["db"];
  runQuery: QueryCtx["runQuery"];
}): Promise<void> {
  if ((await getAuthSession(ctx))?.temporaryUntil !== undefined) {
    fail(
      "TEMPORARY_SESSION",
      "Esta é uma sessão temporária. Faça isso pelo celular ou no seu computador.",
    );
  }
}

/** O mesmo, para actions. */
export const requirePermanentSession = internalQuery({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    await assertPermanentSession(ctx);
    return null;
  },
});

/**
 * Retorna o `userId` autenticado APENAS se a sessão estiver ativa E não estiver
 * pendente de MFA. Use este helper em queries/mutations protegidas.
 */
export async function getVerifiedAuthUserId(ctx: {
  auth: Auth;
  db: QueryCtx["db"];
  runQuery: QueryCtx["runQuery"];
}): Promise<Id<"users"> | null> {
  const session = await getAuthSession(ctx);
  if (session === null || session.mfaPending) {
    return null;
  }
  return session.userId;
}

/**
 * Retorna o `userId` autenticado apenas se a sessão estiver ativa e sem MFA pendente.
 * Usado pelo `getUserId` do `@convex-dev/mcp` (que recebe apenas `{ auth }` em actions).
 */
export const getVerifiedUserId = internalQuery({
  args: {},
  returns: v.union(v.id("users"), v.null()),
  handler: async (ctx) => {
    return await getVerifiedAuthUserId(ctx);
  },
});

/** Como `getVerifiedUserId`, mas recusa a sessão temporária (novas conexões MCP, #31). */
export const getPermanentUserId = internalQuery({
  args: {},
  returns: v.union(v.id("users"), v.null()),
  handler: async (ctx) => {
    await assertPermanentSession(ctx);
    return await getVerifiedAuthUserId(ctx);
  },
});

/**
 * Ponto de extensão chamado pelo T6 após validar TOTP ou backup code:
 * promove uma sessão `pending` para `verified`.
 */
export const markSessionMfaVerified = internalMutation({
  args: {
    sessionId: v.string(),
  },
  returns: v.boolean(),
  handler: async (ctx, { sessionId }) => await markSessionVerified(ctx, sessionId),
});

/** Promove a sessão para `verified` na transação de quem chama. */
export async function markSessionVerified(
  ctx: Pick<MutationCtx, "db">,
  sessionId: string,
): Promise<boolean> {
  const state = await ctx.db
    .query("authSessionStates")
    .withIndex("by_sessionId", (q) => q.eq("sessionId", sessionId))
    .unique();
  if (state === null) {
    return false;
  }
  await ctx.db.patch("authSessionStates", state._id, {
    mfaStatus: "verified",
    mfaVerifiedAt: Date.now(),
  });
  return true;
}

/**
 * Atualiza a flag de exigência de MFA do usuário (ponto de extensão para T6).
 */
export const setUserMfaRequired = internalMutation({
  args: {
    userId: v.id("users"),
    required: v.boolean(),
  },
  returns: v.null(),
  handler: async (ctx, { userId, required }) => {
    await ctx.db.patch("users", userId, {
      mfaRequired: required,
    });
    return null;
  },
});
