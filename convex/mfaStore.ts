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
import { loadUserMfaPolicy } from "./lib/mfaPolicy";
import { vAuthMethod, vMfaStatus } from "./schema/auth";

const vSealed = v.object({ iv: v.string(), ciphertext: v.string() });

/** Sessão viva + estado de MFA + política do usuário, para as actions decidirem. */
export const sessionContext = internalQuery({
  args: { sessionId: v.string() },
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
  handler: async (ctx, { sessionId }) => {
    const live = await ctx.runQuery(components.auth.public.getSession, { sessionId });
    if (live === null) return null;
    const userId = live.userId as Id<"users">;
    const state = await ctx.db
      .query("authSessionStates")
      .withIndex("by_sessionId", (q) => q.eq("sessionId", sessionId))
      .unique();
    const email = await ctx.runQuery(components.authEmail.verifiedEmails.getPrimaryEmail, {
      userId,
    });
    return {
      sessionId,
      userId,
      authMethod: state?.authMethod ?? "emailPassword",
      mfaStatus: state?.mfaStatus ?? "not_required",
      policy: await loadUserMfaPolicy(ctx.db, userId),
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
