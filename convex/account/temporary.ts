// Sessão temporária (#31): prazo fixo, que não renova com o uso. Só o celular estende
// (`phoneLogin.extendSession`), com a passkey.
import { v } from "convex/values";
import { components, internal } from "../_generated/api";
import type { Doc } from "../_generated/dataModel";
import { internalMutation, mutation, type MutationCtx } from "../_generated/server";
import { recordAudit } from "../audit";
import { assertPermanentSession, getAuthSession } from "../authSession";
import { fail } from "../lib/errors";
import { loadSessionState } from "../lib/liveSession";
import { revokeOidcBySessionIds } from "../oidc/store";

/** Tempos oferecidos: 15 min, 1 h, 4 h e 8 h. */
export const TEMPORARY_MINUTES = [15, 60, 240, 480] as const;

export function assertTemporaryMinutes(minutes: number): void {
  if (!(TEMPORARY_MINUTES as readonly number[]).includes(minutes)) {
    fail("INVALID_DURATION", "Escolha 15 min, 1 h, 4 h ou 8 h.");
  }
}

/** Grava o prazo e agenda o encerramento. O job antigo, se houver, confere o prazo e não faz nada. */
export async function setTemporaryUntil(
  ctx: MutationCtx,
  state: Doc<"authSessionStates">,
  until: number,
): Promise<void> {
  await ctx.db.patch("authSessionStates", state._id, { temporaryUntil: until });
  await ctx.scheduler.runAt(until, internal.account.temporary.expire, {
    sessionId: state.sessionId,
  });
}

/**
 * "Este computador não é meu": a sessão atual passa a ter prazo. Vale também com o MFA
 * pendente, porque a tela de login chama assim que a sessão abre.
 */
export const start = mutation({
  args: { minutes: v.number() },
  returns: v.object({ temporaryUntil: v.number() }),
  handler: async (ctx, { minutes }) => {
    assertTemporaryMinutes(minutes);
    const session = await getAuthSession(ctx);
    if (session === null) fail("UNAUTHENTICATED", "Autenticação necessária.");
    await assertPermanentSession(ctx);
    const state = await loadSessionState(ctx, session.sessionId);
    if (state === null) fail("UNAUTHENTICATED", "Autenticação necessária.");
    const temporaryUntil = Date.now() + minutes * 60_000;
    await setTemporaryUntil(ctx, state, temporaryUntil);
    await recordAudit(ctx, {
      actor: { type: "user", userId: session.userId },
      action: "session.temporary_started",
      target: { type: "user", id: session.userId },
      details: { minutes, device: state.device },
    });
    return { temporaryUntil };
  },
});

/** Encerra a sessão no prazo. Se ela foi estendida, quem encerra é o job do prazo novo. */
export const expire = internalMutation({
  args: { sessionId: v.string() },
  returns: v.null(),
  handler: async (ctx, { sessionId }) => {
    const state = await loadSessionState(ctx, sessionId);
    if (state?.temporaryUntil === undefined || Date.now() < state.temporaryUntil) return null;
    const revoked = await ctx.runMutation(components.auth.public.revokeSessions, {
      sessionIds: [sessionId],
    });
    await revokeOidcBySessionIds(ctx, [sessionId], "session_expired");
    if (revoked.length > 0) {
      await recordAudit(ctx, {
        actor: { type: "system" },
        action: "session.temporary_expired",
        target: { type: "user", id: state.userId },
        details: { device: state.device },
      });
    }
    return null;
  },
});
