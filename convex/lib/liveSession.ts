// Sessão viva: existe no Convex Auth e, se for temporária (#31), ainda está no prazo.
// Toda leitura de sessão passa por aqui, para o prazo valer mesmo antes de o job encerrar.
import { components } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";

export type LiveSession = {
  userId: Id<"users">;
  state: Doc<"authSessionStates"> | null;
};

export async function loadSessionState(
  ctx: Pick<QueryCtx, "db">,
  sessionId: string,
): Promise<Doc<"authSessionStates"> | null> {
  return await ctx.db
    .query("authSessionStates")
    .withIndex("by_sessionId", (q) => q.eq("sessionId", sessionId))
    .unique();
}

export function isTemporaryExpired(
  state: Pick<Doc<"authSessionStates">, "temporaryUntil"> | null | undefined,
  now = Date.now(),
): boolean {
  return state?.temporaryUntil !== undefined && now >= state.temporaryUntil;
}

export async function loadLiveSession(
  ctx: Pick<QueryCtx, "db" | "runQuery">,
  sessionId: string,
): Promise<LiveSession | null> {
  const live = await ctx.runQuery(components.auth.public.getSession, { sessionId });
  if (live === null) return null;
  const state = await loadSessionState(ctx, sessionId);
  if (isTemporaryExpired(state)) return null;
  return { userId: live.userId as Id<"users">, state };
}
