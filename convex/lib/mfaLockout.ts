// Bloqueio progressivo do desafio de MFA (contra força bruta distribuída no código).
import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { recordAudit } from "../audit";
import type { Actor } from "./validators";

/** Erros seguidos na mesma sessão pendente: a sessão cai e é preciso digitar a senha de novo. */
export const MFA_MAX_FAILURES_PER_SESSION = 5;
/** Erros seguidos na conta (somando sessões) até bloquear o MFA. */
export const MFA_MAX_FAILURES_BEFORE_LOCK = 10;
/** Primeiro bloqueio; cada bloqueio seguinte dobra, até o máximo. */
export const MFA_LOCK_BASE_MS = 60 * 60 * 1000;
export const MFA_LOCK_MAX_MS = 24 * 60 * 60 * 1000;

/** Duração do bloqueio de número `lockouts` (1 = primeiro). */
export function lockDurationMs(lockouts: number): number {
  return Math.min(MFA_LOCK_BASE_MS * 2 ** (lockouts - 1), MFA_LOCK_MAX_MS);
}

/**
 * Tira o bloqueio, zera a escada (erros e bloqueios anteriores) e o limite de
 * tentativas por usuário do desafio. Grava `mfa.unlocked`
 * só quando havia bloqueio ativo. Sem TOTP ativo, não faz nada.
 */
export async function clearMfaLock(
  ctx: MutationCtx,
  userId: Id<"users">,
  by: { actor: Actor; reason: "password_reset" | "admin" },
): Promise<boolean> {
  const totp = await ctx.db
    .query("mfaTotp")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .unique();
  if (!totp || totp.status !== "active") return false;
  const wasLocked = totp.lockedUntil !== undefined && totp.lockedUntil > Date.now();
  await ctx.db.patch("mfaTotp", totp._id, {
    failedAttempts: 0,
    lockouts: 0,
    lockedUntil: undefined,
  });
  // Quem acabou de provar ser o dono não espera a janela do limite por usuário.
  const rate = await ctx.db
    .query("rateLimits")
    .withIndex("by_name_key", (q) => q.eq("name", "mfa_challenge.user").eq("key", userId))
    .unique();
  if (rate) await ctx.db.delete("rateLimits", rate._id);
  if (wasLocked) {
    await recordAudit(ctx, {
      actor: by.actor,
      action: "mfa.unlocked",
      target: { type: "user", id: userId },
      details: { by: by.reason },
    });
  }
  return wasLocked;
}
