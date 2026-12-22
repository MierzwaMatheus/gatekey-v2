import { v } from "convex/values";
import { components } from "../_generated/api";
import { mutation, query, type QueryCtx } from "../_generated/server";
import { getAuthSession, type AuthSessionInfo } from "../authSession";
import { fail } from "../lib/errors";
import { isTemporaryExpired } from "../lib/liveSession";
import { revokeOidcBySessionIds } from "../oidc/store";
import { vAuthMethod, vMfaStatus } from "../schema/auth";

async function requireVerifiedSession(ctx: QueryCtx): Promise<AuthSessionInfo> {
  const session = await getAuthSession(ctx);
  if (session === null) {
    fail("UNAUTHENTICATED", "Autenticação necessária.");
  }
  if (session.mfaPending) {
    fail("MFA_REQUIRED", "Verificação MFA pendente.");
  }
  return session;
}

const vSessionItem = v.object({
  sessionId: v.string(),
  creationTime: v.number(),
  lastRefreshedAt: v.number(),
  authMethod: vAuthMethod,
  mfaStatus: vMfaStatus,
  isCurrent: v.boolean(),
  /** Sessão temporária (#31): até quando vale. */
  temporaryUntil: v.optional(v.number()),
  device: v.optional(v.string()),
});

/**
 * Lista as sessões ativas do usuário autenticado (sem MFA pendente),
 * enriquecidas com método de autenticação, status de MFA e flag `isCurrent`.
 */
export const list = query({
  args: {},
  returns: v.array(vSessionItem),
  handler: async (ctx) => {
    const session = await requireVerifiedSession(ctx);
    const [sessions, states] = await Promise.all([
      ctx.runQuery(components.auth.public.listSessions, { userId: session.userId }),
      ctx.db
        .query("authSessionStates")
        .withIndex("by_userId", (q) => q.eq("userId", session.userId))
        .collect(),
    ]);

    const stateBySessionId = new Map(states.map((s) => [s.sessionId, s]));

    return sessions.flatMap((item) => {
      const state = stateBySessionId.get(item.sessionId);
      if (isTemporaryExpired(state)) return [];
      return {
        sessionId: item.sessionId,
        creationTime: item.creationTime,
        lastRefreshedAt: item.lastRefreshedAt,
        authMethod: state?.authMethod ?? "emailPassword",
        mfaStatus: state?.mfaStatus ?? "pending",
        isCurrent: item.sessionId === session.sessionId,
        temporaryUntil: state?.temporaryUntil,
        device: state?.device,
      };
    });
  },
});

/** Revoga uma sessão específica pertencente ao usuário autenticado. */
export const revoke = mutation({
  args: { sessionId: v.string() },
  returns: v.boolean(),
  handler: async (ctx, { sessionId }) => {
    const session = await requireVerifiedSession(ctx);
    const sessions = await ctx.runQuery(components.auth.public.listSessions, {
      userId: session.userId,
    });
    const ownsSession = sessions.some((s) => s.sessionId === sessionId);
    if (!ownsSession) {
      fail("NOT_FOUND", "Sessão não encontrada.");
    }
    const revoked = await ctx.runMutation(components.auth.public.revokeSessions, {
      sessionIds: [sessionId],
    });
    await revokeOidcBySessionIds(ctx, [sessionId], "session_ended");
    return revoked.length > 0;
  },
});

/** Revoga todas as sessões do usuário autenticado (inclusive a atual). */
export const signOutAll = mutation({
  args: {},
  returns: v.number(),
  handler: async (ctx) => {
    const session = await requireVerifiedSession(ctx);
    const sessions = await ctx.runQuery(components.auth.public.listSessions, {
      userId: session.userId,
    });
    if (sessions.length === 0) {
      return 0;
    }
    const sessionIds = sessions.map((s) => s.sessionId);
    const revoked = await ctx.runMutation(components.auth.public.revokeSessions, {
      sessionIds,
    });
    await revokeOidcBySessionIds(ctx, sessionIds, "session_ended");
    return revoked.length;
  },
});
