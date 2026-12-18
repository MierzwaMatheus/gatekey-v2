// Leitura e escrita do MFA no banco. Tudo interno: quem chama são as actions de
// `mfa.ts`, que fazem a parte de criptografia (IV aleatório, HMAC, hash).
import { v } from "convex/values";
import { components } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import {
  internalMutation,
  internalQuery,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { markSessionVerified } from "./authSession";
import { recordAudit } from "./audit";
import { fail } from "./lib/errors";
import {
  lockDurationMs,
  MFA_MAX_FAILURES_BEFORE_LOCK,
  MFA_MAX_FAILURES_PER_SESSION,
} from "./lib/mfaLockout";
import { isAppMfaActive } from "./lib/appMfa";
import { loadUserMfaPolicy, type MfaPolicy } from "./lib/mfaPolicy";
import { getPrimaryEmail } from "./lib/userEmails";
import { sendMfaLockedEmail } from "./emails/send";
import { vAuthMethod, vMfaStatus } from "./schema/auth";

const vSealed = v.object({ iv: v.string(), ciphertext: v.string() });

/** Sessão viva + estado de MFA + política do usuário, para as actions decidirem. */
/**
 * Pessoa vinda de um app que exige MFA (#30): a política dela sobe para opcional, para poder
 * cadastrar o código mesmo que os tenants dela estejam com MFA desligado.
 */
async function withAppMfa(
  ctx: QueryCtx,
  policy: MfaPolicy,
  authRequestId: string | undefined,
): Promise<MfaPolicy> {
  if (policy !== "off" || authRequestId === undefined) return policy;
  const req = await ctx.db
    .query("oidcAuthRequests")
    .withIndex("by_requestId", (q) => q.eq("requestId", authRequestId))
    .unique();
  if (!req || req.status !== "pending" || Date.now() >= req.expiresAt) return policy;
  const [client, tenant] = await Promise.all([
    ctx.db.get("clients", req.clientDocId),
    ctx.db.get("tenants", req.tenantId),
  ]);
  return client && tenant && isAppMfaActive(client, tenant) ? "optional" : policy;
}

export const sessionContext = internalQuery({
  args: { sessionId: v.string(), authRequestId: v.optional(v.string()) },
  returns: v.union(
    v.null(),
    v.object({
      sessionId: v.string(),
      userId: v.id("users"),
      authMethod: vAuthMethod,
      mfaStatus: vMfaStatus,
      policy: v.union(v.literal("off"), v.literal("optional"), v.literal("required")),
      email: v.union(v.string(), v.null()),
    }),
  ),
  handler: async (ctx, { sessionId, authRequestId }) => {
    const live = await ctx.runQuery(components.auth.public.getSession, { sessionId });
    if (live === null) return null;
    const userId = live.userId as Id<"users">;
    const state = await ctx.db
      .query("authSessionStates")
      .withIndex("by_sessionId", (q) => q.eq("sessionId", sessionId))
      .unique();
    const email = await getPrimaryEmail(ctx, userId);
    return {
      sessionId,
      userId,
      authMethod: state?.authMethod ?? "emailPassword",
      mfaStatus: state?.mfaStatus ?? "not_required",
      policy: await withAppMfa(ctx, await loadUserMfaPolicy(ctx.db, userId), authRequestId),
      email,
    };
  },
});

export const getTotp = internalQuery({
  args: { userId: v.id("users") },
  handler: async (ctx, { userId }) =>
    await ctx.db
      .query("mfaTotp")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .unique(),
});

/** Guarda (ou troca) o cadastro pendente. Recusa se já houver TOTP ativo. */
export const savePendingTotp = internalMutation({
  args: { userId: v.id("users"), secret: vSealed, expiresAt: v.number() },
  returns: v.null(),
  handler: async (ctx, { userId, secret, expiresAt }) => {
    const row = await ctx.db
      .query("mfaTotp")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .unique();
    if (row?.status === "active") fail("MFA_ALREADY_ENABLED", "O MFA já está ativo.");
    const pending = {
      userId,
      status: "pending" as const,
      secret,
      createdAt: Date.now(),
      expiresAt,
      failedAttempts: 0,
    };
    if (row) await ctx.db.replace("mfaTotp", row._id, pending);
    else await ctx.db.insert("mfaTotp", pending);
    return null;
  },
});

async function replaceBackupCodes(ctx: MutationCtx, userId: Id<"users">, hashes: string[]) {
  const old = await ctx.db
    .query("mfaBackupCodes")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .collect();
  for (const row of old) await ctx.db.delete("mfaBackupCodes", row._id);
  const createdAt = Date.now();
  for (const codeHash of hashes) {
    await ctx.db.insert("mfaBackupCodes", { userId, codeHash, createdAt });
  }
}

/**
 * Confirma o cadastro: o código bateu com o segredo pendente (`secretIv` garante que é
 * o mesmo segredo que a action conferiu). Ativa, grava os backup codes e verifica a sessão.
 */
export const activateTotp = internalMutation({
  args: {
    userId: v.id("users"),
    sessionId: v.string(),
    secretIv: v.string(),
    step: v.number(),
    backupCodeHashes: v.array(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const row = await ctx.db
      .query("mfaTotp")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .unique();
    if (!row || row.status !== "pending" || row.secret.iv !== args.secretIv) {
      fail("MFA_NO_ENROLLMENT", "Nenhum cadastro de MFA em andamento.");
    }
    const now = Date.now();
    await ctx.db.patch("mfaTotp", row._id, {
      status: "active",
      activatedAt: now,
      expiresAt: undefined,
      lastUsedStep: args.step,
      failedAttempts: 0,
    });
    await replaceBackupCodes(ctx, args.userId, args.backupCodeHashes);
    await markSessionVerified(ctx, args.sessionId);
    await recordAudit(ctx, {
      actor: { type: "user", userId: args.userId },
      action: "mfa.totp_enrolled",
      target: { type: "user", id: args.userId },
      details: { backupCodes: args.backupCodeHashes.length },
    });
    return null;
  },
});

/** Backup codes ainda não usados (no máximo 10 linhas por usuário). */
export async function remainingBackupCodes(
  ctx: Pick<QueryCtx, "db">,
  userId: Id<"users">,
): Promise<number> {
  const rows = await ctx.db
    .query("mfaBackupCodes")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .collect();
  return rows.filter((r) => r.usedAt === undefined).length;
}

/** A cada quantas falhas seguidas o audit log ganha um `mfa.challenge_failed_repeatedly`. */
export const MFA_FAILURE_AUDIT_EVERY = 5;

const vProof = v.union(
  v.object({ kind: v.literal("totp"), step: v.number() }),
  v.object({ kind: v.literal("backup_code"), codeHash: v.string() }),
  /** O código não bateu com nada (só conta a falha). */
  v.object({ kind: v.literal("none") }),
);

/**
 * Gasta a prova de MFA, atomicamente: o passo TOTP só vale se for maior que o
 * último usado (replay), o backup code só se ainda não foi usado. No acerto, zera
 * as falhas e aplica `onSuccess`; no erro, conta a falha. Não lança: a falha
 * precisa ficar gravada; quem lança é a action.
 */
export const consumeProof = internalMutation({
  args: {
    userId: v.id("users"),
    proof: vProof,
    ip: v.union(v.string(), v.null()),
    onSuccess: v.union(
      v.object({ kind: v.literal("verifySession"), sessionId: v.string() }),
      /** Desativa o TOTP e apaga os backup codes. */
      v.object({ kind: v.literal("disableTotp") }),
    ),
  },
  returns: v.union(
    v.object({
      ok: v.literal(true),
      method: v.union(v.literal("totp"), v.literal("backup_code")),
      backupCodesRemaining: v.number(),
    }),
    v.object({
      ok: v.literal(false),
      /** `invalid`: código errado; `session_ended`: a sessão caiu; `locked`: MFA bloqueado. */
      reason: v.union(v.literal("invalid"), v.literal("session_ended"), v.literal("locked")),
      lockedUntil: v.optional(v.number()),
    }),
  ),
  handler: async (ctx, { userId, proof, ip, onSuccess }) => {
    const totp = await ctx.db
      .query("mfaTotp")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .unique();
    if (!totp || totp.status !== "active")
      return { ok: false as const, reason: "invalid" as const };
    const now = Date.now();
    // Durante o bloqueio nada é conferido nem contado, nem o código certo.
    if (totp.lockedUntil !== undefined && totp.lockedUntil > now) {
      return { ok: false as const, reason: "locked" as const, lockedUntil: totp.lockedUntil };
    }
    const actor = { type: "user" as const, userId };
    const target = { type: "user", id: userId };

    let accepted = false;
    if (proof.kind === "totp" && proof.step > (totp.lastUsedStep ?? -Infinity)) {
      await ctx.db.patch("mfaTotp", totp._id, { lastUsedStep: proof.step });
      accepted = true;
    } else if (proof.kind === "backup_code") {
      const row = await ctx.db
        .query("mfaBackupCodes")
        .withIndex("by_user_hash", (q) => q.eq("userId", userId).eq("codeHash", proof.codeHash))
        .first();
      if (row && row.usedAt === undefined) {
        await ctx.db.patch("mfaBackupCodes", row._id, { usedAt: Date.now() });
        await recordAudit(ctx, {
          actor,
          action: "mfa.backup_code_used",
          target,
          details: { remaining: await remainingBackupCodes(ctx, userId), ip },
        });
        accepted = true;
      }
    }

    if (!accepted) {
      const failedAttempts = totp.failedAttempts + 1;
      if (failedAttempts % MFA_FAILURE_AUDIT_EVERY === 0) {
        await recordAudit(ctx, {
          actor,
          action: "mfa.challenge_failed_repeatedly",
          target,
          details: { failedAttempts, ip },
        });
      }
      if (failedAttempts < MFA_MAX_FAILURES_BEFORE_LOCK) {
        await ctx.db.patch("mfaTotp", totp._id, { failedAttempts });
        const sessionEnded =
          onSuccess.kind === "verifySession" &&
          (await countSessionFailure(ctx, onSuccess.sessionId));
        return {
          ok: false as const,
          reason: sessionEnded ? ("session_ended" as const) : ("invalid" as const),
        };
      }
      // No bloqueio a sessão fica: a tela mostra até quando, e nada é conferido até lá.
      const lockouts = (totp.lockouts ?? 0) + 1;
      const lockedUntil = now + lockDurationMs(lockouts);
      await ctx.db.patch("mfaTotp", totp._id, { failedAttempts: 0, lockouts, lockedUntil });
      await recordAudit(ctx, {
        actor,
        action: "mfa.locked",
        target,
        details: { lockedUntil, lockouts, ip },
      });
      await sendMfaLockedEmail(ctx, userId, lockedUntil);
      return { ok: false as const, reason: "locked" as const, lockedUntil };
    }

    const method = proof.kind === "totp" ? ("totp" as const) : ("backup_code" as const);
    if (onSuccess.kind === "disableTotp") {
      await ctx.db.delete("mfaTotp", totp._id);
      await replaceBackupCodes(ctx, userId, []);
      await recordAudit(ctx, {
        actor,
        action: "mfa.totp_disabled",
        target,
        details: { method, ip },
      });
    } else {
      await ctx.db.patch("mfaTotp", totp._id, { failedAttempts: 0, lockouts: 0 });
      await markSessionVerified(ctx, onSuccess.sessionId);
    }
    return {
      ok: true as const,
      method,
      backupCodesRemaining: await remainingBackupCodes(ctx, userId),
    };
  },
});

/**
 * Conta um erro na sessão pendente. No limite, encerra a sessão (a pessoa digita a
 * senha de novo, passando pelo limite de senha por conta). Devolve se a sessão caiu.
 */
async function countSessionFailure(ctx: MutationCtx, sessionId: string): Promise<boolean> {
  const state = await ctx.db
    .query("authSessionStates")
    .withIndex("by_sessionId", (q) => q.eq("sessionId", sessionId))
    .unique();
  const failures = (state?.mfaFailedAttempts ?? 0) + 1;
  if (failures < MFA_MAX_FAILURES_PER_SESSION) {
    if (state) await ctx.db.patch("authSessionStates", state._id, { mfaFailedAttempts: failures });
    return false;
  }
  await ctx.runMutation(components.auth.public.revokeSessions, { sessionIds: [sessionId] });
  return true;
}

/** Troca todos os backup codes (os antigos deixam de valer). Exige TOTP ativo. */
export const regenerateBackupCodes = internalMutation({
  args: { userId: v.id("users"), backupCodeHashes: v.array(v.string()) },
  returns: v.null(),
  handler: async (ctx, { userId, backupCodeHashes }) => {
    const totp = await ctx.db
      .query("mfaTotp")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .unique();
    if (totp?.status !== "active") fail("MFA_NOT_ENABLED", "O MFA não está ativo.");
    await replaceBackupCodes(ctx, userId, backupCodeHashes);
    await recordAudit(ctx, {
      actor: { type: "user", userId },
      action: "mfa.backup_codes_regenerated",
      target: { type: "user", id: userId },
      details: { count: backupCodeHashes.length },
    });
    return null;
  },
});
