// MFA (T6, decisão #5): TOTP + backup codes. API pública para a tela de conta e o
// login. A criptografia (segredo cifrado, HMAC do TOTP, hash dos backup codes) roda
// nestas actions; as escritas atômicas ficam em `mfaStore.ts`.
import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { action, query, type ActionCtx } from "./_generated/server";
import { getAuthSession } from "./authSession";
import { generateBackupCodes, hashBackupCode } from "./lib/backupCodes";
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

async function requireSession(ctx: ActionCtx): Promise<SessionContext> {
  const identity = await ctx.auth.getUserIdentity();
  if (identity === null) fail("NOT_LOGGED_IN", "Faça login.");
  const session: SessionContext | null = await ctx.runQuery(internal.mfaStore.sessionContext, {
    sessionId: identity.subject,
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

export const startTotpEnrollment = action({
  args: {},
  returns: v.object({ secret: v.string(), otpauthUri: v.string(), expiresAt: v.number() }),
  handler: async (ctx): Promise<{ secret: string; otpauthUri: string; expiresAt: number }> => {
    const session = await requireSession(ctx);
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
  args: { code: v.string() },
  returns: v.object({ backupCodes: v.array(v.string()) }),
  handler: async (ctx, { code }): Promise<{ backupCodes: string[] }> => {
    const session = await requireSession(ctx);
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
    };
  },
});
