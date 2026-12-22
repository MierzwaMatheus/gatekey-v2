// MFA (T6, decisão #5): TOTP + backup codes. API pública para a tela de conta e o
// login. A criptografia (segredo cifrado, HMAC do TOTP, hash dos backup codes) roda
// nestas actions; as escritas atômicas ficam em `mfaStore.ts`.
import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { action, query, type ActionCtx, type QueryCtx } from "./_generated/server";
import { getAuthSession } from "./authSession";
import { enforceRateLimit } from "./rateLimit";
import { generateBackupCodes, hashBackupCode, looksLikeBackupCode } from "./lib/backupCodes";
import { fail } from "./lib/errors";
import { decryptTotpSecret, encryptTotpSecret } from "./lib/mfaCrypto";
import { loadUserMfaPolicy, hasActiveTotp } from "./lib/mfaPolicy";
import { base32Encode, buildOtpauthUri, generateTotpSecret, matchTotpStep } from "./lib/totp";
import { remainingBackupCodes } from "./mfaStore";
import { vMfaStatus } from "./schema/auth";

export const TOTP_ISSUER = "GateKey";
/** Tempo para confirmar o cadastro com o primeiro código. */
export const ENROLLMENT_TTL_MS = 10 * 60_000;

type SessionContext = {
  sessionId: string;
  userId: Id<"users">;
  mfaStatus: "pending" | "enroll_required" | "verified" | "not_required";
  policy: "off" | "optional" | "required";
  email: string | null;
};

async function requireSession(ctx: ActionCtx, authRequestId?: string): Promise<SessionContext> {
  const identity = await ctx.auth.getUserIdentity();
  if (identity === null) fail("NOT_LOGGED_IN", "Faça login.");
  const session: SessionContext | null = await ctx.runQuery(internal.mfaStore.sessionContext, {
    sessionId: identity.subject,
    authRequestId,
  });
  if (session === null) fail("NOT_LOGGED_IN", "Faça login.");
  return session;
}

/** Cadastro: só fora do desafio (quem está `pending` tem de provar o MFA atual antes). */
function assertCanEnroll(session: SessionContext) {
  if (session.mfaStatus === "pending") {
    fail("MFA_PENDING", "Conclua a verificação em duas etapas antes.");
  }
  if (session.policy === "off") {
    fail("MFA_DISABLED", "A verificação em duas etapas está desligada para a sua conta.");
  }
}

/** `authRequestId`: pedido do app que exige MFA (#30), que libera o cadastro. */
export const startTotpEnrollment = action({
  args: { authRequestId: v.optional(v.string()) },
  returns: v.object({ secret: v.string(), otpauthUri: v.string(), expiresAt: v.number() }),
  handler: async (
    ctx,
    { authRequestId },
  ): Promise<{ secret: string; otpauthUri: string; expiresAt: number }> => {
    await ctx.runQuery(internal.authSession.requirePermanentSession, {});
    const session = await requireSession(ctx, authRequestId);
    assertCanEnroll(session);
    const secret = generateTotpSecret();
    const sealed = await encryptTotpSecret(session.userId, secret);
    const expiresAt = Date.now() + ENROLLMENT_TTL_MS;
    await ctx.runMutation(internal.mfaStore.savePendingTotp, {
      userId: session.userId,
      secret: sealed,
      expiresAt,
    });
    const secretBase32 = base32Encode(secret);
    return {
      secret: secretBase32,
      otpauthUri: buildOtpauthUri({
        issuer: TOTP_ISSUER,
        account: session.email ?? session.userId,
        secretBase32,
      }),
      expiresAt,
    };
  },
});

export const confirmTotpEnrollment = action({
  args: { code: v.string(), authRequestId: v.optional(v.string()) },
  returns: v.object({ backupCodes: v.array(v.string()) }),
  handler: async (ctx, { code, authRequestId }): Promise<{ backupCodes: string[] }> => {
    await ctx.runQuery(internal.authSession.requirePermanentSession, {});
    const session = await requireSession(ctx, authRequestId);
    assertCanEnroll(session);
    const userId = session.userId;
    const row = await ctx.runQuery(internal.mfaStore.getTotp, { userId });
    if (row?.status === "active") fail("MFA_ALREADY_ENABLED", "O MFA já está ativo.");
    if (!row) fail("MFA_NO_ENROLLMENT", "Nenhum cadastro de MFA em andamento.");
    if ((row.expiresAt ?? 0) < Date.now()) {
      fail("MFA_ENROLLMENT_EXPIRED", "O cadastro venceu. Comece de novo.");
    }
    const secret = await decryptTotpSecret(session.userId, row.secret);
    const step = await matchTotpStep(secret, code, Date.now());
    if (step === null) fail("MFA_INVALID_CODE", "Código inválido.");

    const backupCodes = generateBackupCodes();
    const backupCodeHashes = await Promise.all(
      backupCodes.map((c) => hashBackupCode(session.userId, c)),
    );
    await ctx.runMutation(internal.mfaStore.activateTotp, {
      userId,
      sessionId: session.sessionId,
      secretIv: row.secret.iv,
      step,
      backupCodeHashes,
    });
    return { backupCodes };
  },
});

const vMethod = v.union(v.literal("totp"), v.literal("backup_code"));
type ProofResult = { method: "totp" | "backup_code"; backupCodesRemaining: number };
type OnSuccess = { kind: "verifySession"; sessionId: string } | { kind: "disableTotp" };

/**
 * Confere um código (TOTP de 6 dígitos ou backup code) do usuário, com rate limit
 * `mfa_challenge` por usuário e por IP, e gasta a prova numa transação só.
 */
async function proveMfa(
  ctx: ActionCtx,
  session: SessionContext,
  code: string,
  onSuccess: OnSuccess,
): Promise<ProofResult> {
  const { ip } = await ctx.meta.getRequestMetadata();
  await enforceRateLimit(ctx, "mfa_challenge.user", session.userId);
  await enforceRateLimit(ctx, "mfa_challenge.ip", ip ?? "unknown");

  const totp = await ctx.runQuery(internal.mfaStore.getTotp, { userId: session.userId });
  if (totp?.status !== "active") fail("MFA_NOT_ENABLED", "O MFA não está ativo.");

  let proof:
    { kind: "totp"; step: number } | { kind: "backup_code"; codeHash: string } | { kind: "none" } =
    { kind: "none" };
  if (looksLikeBackupCode(code)) {
    proof = { kind: "backup_code", codeHash: await hashBackupCode(session.userId, code) };
  } else {
    const secret = await decryptTotpSecret(session.userId, totp.secret);
    const step = await matchTotpStep(secret, code, Date.now());
    if (step !== null) proof = { kind: "totp", step };
  }
  const result = await ctx.runMutation(internal.mfaStore.consumeProof, {
    userId: session.userId,
    proof,
    ip,
    onSuccess,
  });
  if (!result.ok) {
    if (result.reason === "locked") {
      throw new ConvexError({
        code: "MFA_LOCKED",
        message: "Verificação bloqueada por excesso de tentativas.",
        lockedUntil: result.lockedUntil!,
      });
    }
    if (result.reason === "session_ended") {
      fail("MFA_SESSION_ENDED", "Muitos códigos errados. Entre com a senha de novo.");
    }
    fail("MFA_INVALID_CODE", "Código inválido.");
  }
  return { method: result.method, backupCodesRemaining: result.backupCodesRemaining };
}

/** Desafio do login por senha: libera a sessão `pending` com TOTP ou backup code. */
export const verifyChallenge = action({
  args: { code: v.string() },
  returns: v.object({ method: vMethod, backupCodesRemaining: v.number() }),
  handler: async (ctx, { code }): Promise<ProofResult> => {
    const session = await requireSession(ctx);
    if (session.mfaStatus !== "pending") {
      fail("MFA_NOT_PENDING", "Esta sessão não está aguardando verificação.");
    }
    return await proveMfa(ctx, session, code, {
      kind: "verifySession",
      sessionId: session.sessionId,
    });
  },
});

/** Gerenciar o MFA pede sessão completa: nem desafio pendente, nem cadastro obrigatório, nem temporária (#31). */
async function requireFullSession(ctx: ActionCtx): Promise<SessionContext> {
  await ctx.runQuery(internal.authSession.requirePermanentSession, {});
  const session = await requireSession(ctx);
  if (session.mfaStatus === "pending" || session.mfaStatus === "enroll_required") {
    fail("MFA_PENDING", "Conclua a verificação em duas etapas antes.");
  }
  return session;
}

/** Desativa o TOTP; exige um código TOTP ou backup code válido. */
export const disableTotp = action({
  args: { code: v.string() },
  returns: v.null(),
  handler: async (ctx, { code }): Promise<null> => {
    const session = await requireFullSession(ctx);
    await proveMfa(ctx, session, code, { kind: "disableTotp" });
    return null;
  },
});

/** Gera 10 backup codes novos (mostrados uma vez) e invalida os antigos. */
export const regenerateBackupCodes = action({
  args: {},
  returns: v.object({ backupCodes: v.array(v.string()) }),
  handler: async (ctx): Promise<{ backupCodes: string[] }> => {
    const session = await requireFullSession(ctx);
    const backupCodes = generateBackupCodes();
    const backupCodeHashes = await Promise.all(
      backupCodes.map((c) => hashBackupCode(session.userId, c)),
    );
    await ctx.runMutation(internal.mfaStore.regenerateBackupCodes, {
      userId: session.userId,
      backupCodeHashes,
    });
    return { backupCodes };
  },
});

/** Estado do MFA do usuário logado (tela de conta e tela de desafio). */
export const status = query({
  args: {},
  returns: v.union(
    v.null(),
    v.object({
      policy: v.union(v.literal("off"), v.literal("optional"), v.literal("required")),
      totpEnabled: v.boolean(),
      backupCodesRemaining: v.number(),
      sessionMfaStatus: vMfaStatus,
      /** Até quando o desafio está bloqueado; ausente quando não há bloqueio. */
      lockedUntil: v.optional(v.number()),
    }),
  ),
  handler: async (ctx) => {
    const session = await getAuthSession(ctx);
    if (session === null) return null;
    return {
      policy: await loadUserMfaPolicy(ctx.db, session.userId),
      totpEnabled: await hasActiveTotp(ctx.db, session.userId),
      backupCodesRemaining: await remainingBackupCodes(ctx, session.userId),
      sessionMfaStatus: session.mfaStatus,
      lockedUntil: await activeLockUntil(ctx, session.userId),
    };
  },
});

async function activeLockUntil(
  ctx: Pick<QueryCtx, "db">,
  userId: Id<"users">,
): Promise<number | undefined> {
  const totp = await ctx.db
    .query("mfaTotp")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .unique();
  const until = totp?.lockedUntil;
  return until !== undefined && until > Date.now() ? until : undefined;
}
