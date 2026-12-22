import { v } from "convex/values";
import { components } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { mutation, query, type MutationCtx, type QueryCtx } from "../_generated/server";
import { recordAudit } from "../audit";
import { getAuthSession, type AuthSessionInfo } from "../authSession";
import { fail } from "../lib/errors";
import { isTemporaryExpired, loadSessionState } from "../lib/liveSession";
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

/** Sessões ativas da pessoa, com método, aparelho e prazo. Também serve ao MCP. */
export async function listUserSessions(ctx: QueryCtx, userId: Id<"users">) {
  const [sessions, states] = await Promise.all([
    ctx.runQuery(components.auth.public.listSessions, { userId }),
    ctx.db
      .query("authSessionStates")
      .withIndex("by_userId", (q) => q.eq("userId", userId))
      .collect(),
  ]);
  const stateBySessionId = new Map(states.map((s) => [s.sessionId, s]));
  return sessions.flatMap((item) => {
    const state = stateBySessionId.get(item.sessionId);
    if (isTemporaryExpired(state)) return [];
    return [
      {
        sessionId: item.sessionId,
        creationTime: item.creationTime,
        lastRefreshedAt: item.lastRefreshedAt,
        authMethod: state?.authMethod ?? ("emailPassword" as const),
        mfaStatus: state?.mfaStatus ?? ("pending" as const),
        temporaryUntil: state?.temporaryUntil,
        device: state?.device,
      },
    ];
  });
}

/** Encerra uma sessão da pessoa, no GateKey e nos apps abertos por ela. */
export async function revokeUserSession(
  ctx: MutationCtx,
  userId: Id<"users">,
  sessionId: string,
): Promise<boolean> {
  const sessions = await ctx.runQuery(components.auth.public.listSessions, { userId });
  if (!sessions.some((s) => s.sessionId === sessionId)) {
    fail("NOT_FOUND", "Sessão não encontrada.");
  }
  const revoked = await ctx.runMutation(components.auth.public.revokeSessions, {
    sessionIds: [sessionId],
  });
  await revokeOidcBySessionIds(ctx, [sessionId], "session_ended");
  await recordAudit(ctx, {
    actor: { type: "user", userId },
    action: "session.revoked",
    target: { type: "user", id: userId },
    details: { device: (await loadSessionState(ctx, sessionId))?.device },
  });
  return revoked.length > 0;
}

/** Lista as sessões ativas do usuário autenticado (sem MFA pendente). */
export const list = query({
  args: {},
  returns: v.array(vSessionItem),
  handler: async (ctx) => {
    const session = await requireVerifiedSession(ctx);
    return (await listUserSessions(ctx, session.userId)).map((item) => ({
      ...item,
      isCurrent: item.sessionId === session.sessionId,
    }));
  },
});

/** Revoga uma sessão específica pertencente ao usuário autenticado. */
export const revoke = mutation({
  args: { sessionId: v.string() },
  returns: v.boolean(),
  handler: async (ctx, { sessionId }) => {
    const { userId } = await requireVerifiedSession(ctx);
    return await revokeUserSession(ctx, userId, sessionId);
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
