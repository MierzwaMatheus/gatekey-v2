// Exclusão da própria conta (#29). A pessoa digita o e-mail da conta, recebe um código de
// 6 dígitos e confirma. Apaga login, e-mails, senha, passkeys, MFA, Google, sessões, acessos,
// perfil e preferências; derruba a sessão em todos os apps (back-channel). O audit log fica,
// com o e-mail tirado dos detalhes. Sem MCP: ação rara e sem volta.
import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";
import { components, internal } from "../_generated/api";
import type { Doc, Id, TableNames } from "../_generated/dataModel";
import {
  action,
  internalMutation,
  internalQuery,
  mutation,
  type MutationCtx,
  type QueryCtx,
} from "../_generated/server";
import { requireVerifiedUser } from "../admin/auth";
import { recordAudit } from "../audit";
import { assertPermanentSession } from "../authSession";
import { scheduleBackchannelLogout } from "../backchannel";
import { sendAccountDeletionCodeEmail } from "../emails/send";
import { hashClientSecret } from "../lib/clientSecret";
import { deleteGrant, deletePendingAccess } from "../lib/accessStore";
import { fail } from "../lib/errors";
import { bumpGrantVersion } from "../lib/grantVersion";
import { getNormalizedVerifiedEmails } from "../lib/userEmails";
import { revokeOidcBySessionIds } from "../oidc/store";

export const CODE_TTL_MS = 15 * 60_000;
export const MAX_ATTEMPTS = 5;
const AUDIT_SCRUB_BATCH = 200;
const ANONYMOUS = "usuário excluído";

/** O último super admin não sai: o GateKey precisa de pelo menos um. */
async function assertNotLastSuperAdmin(ctx: QueryCtx, userId: Id<"users">) {
  const mine = await ctx.db
    .query("superAdmins")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .first();
  if (!mine) return;
  const some = await ctx.db.query("superAdmins").take(2);
  if (some.length < 2) {
    fail(
      "LAST_SUPER_ADMIN",
      "Você é o único super admin. Nomeie outro super admin antes de excluir sua conta.",
    );
  }
}

/** Confere o e-mail digitado contra os e-mails verificados da conta e as travas de admin. */
export const checkRequest = internalQuery({
  args: { email: v.string() },
  handler: async (ctx, { email }) => {
    await assertPermanentSession(ctx);
    const userId = await requireVerifiedUser(ctx);
    const typed = email.trim().toLowerCase();
    const emails = await getNormalizedVerifiedEmails(ctx, userId);
    if (!emails.includes(typed)) {
      fail("EMAIL_MISMATCH", "Digite o e-mail desta conta.");
    }
    await assertNotLastSuperAdmin(ctx, userId);
    return { userId, email: typed };
  },
});

export const storeCode = internalMutation({
  args: { userId: v.id("users"), email: v.string(), code: v.string() },
  handler: async (ctx, { userId, email, code }) => {
    const old = await ctx.db
      .query("accountDeletionCodes")
      .withIndex("by_userId", (q) => q.eq("userId", userId))
      .collect();
    for (const row of old) await ctx.db.delete("accountDeletionCodes", row._id);
    const now = Date.now();
    const expiresAt = now + CODE_TTL_MS;
    await ctx.db.insert("accountDeletionCodes", {
      userId,
      codeHash: await hashClientSecret(code),
      expiresAt,
      attempts: 0,
      createdAt: now,
    });
    await sendAccountDeletionCodeEmail(ctx, email, code, expiresAt);
  },
});

/** Passo 1: manda o código ao e-mail da conta. Em action para o código ser aleatório de verdade. */
export const requestCode = action({
  args: { email: v.string() },
  returns: v.null(),
  handler: async (ctx, { email }) => {
    const target = await ctx.runQuery(internal.account.deletion.checkRequest, { email });
    const n = crypto.getRandomValues(new Uint32Array(1))[0]! % 1_000_000;
    const code = String(n).padStart(6, "0");
    await ctx.runMutation(internal.account.deletion.storeCode, { ...target, code });
    return null;
  },
});

/**
 * Passo 2: confere o código e exclui a conta. Código errado não lança erro: o erro desfaria a
 * contagem de tentativas na mesma transação.
 */
export const confirm = mutation({
  args: { code: v.string() },
  returns: v.union(
    v.object({ status: v.literal("deleted") }),
    v.object({ status: v.literal("invalid"), attemptsLeft: v.number() }),
    v.object({ status: v.literal("too_many_attempts") }),
  ),
  handler: async (ctx, { code }) => {
    await assertPermanentSession(ctx);
    const userId = await requireVerifiedUser(ctx);
    const row = await ctx.db
      .query("accountDeletionCodes")
      .withIndex("by_userId", (q) => q.eq("userId", userId))
      .first();
    if (!row || row.expiresAt < Date.now()) {
      fail("CODE_EXPIRED", "O código venceu. Peça um novo.");
    }
    if ((await hashClientSecret(code.trim())) !== row.codeHash) {
      const attempts = row.attempts + 1;
      if (attempts >= MAX_ATTEMPTS) {
        await ctx.db.delete("accountDeletionCodes", row._id);
        return { status: "too_many_attempts" as const };
      }
      await ctx.db.patch("accountDeletionCodes", row._id, { attempts });
      return { status: "invalid" as const, attemptsLeft: MAX_ATTEMPTS - attempts };
    }
    await assertNotLastSuperAdmin(ctx, userId);
    await deleteAccount(ctx, userId);
    return { status: "deleted" as const };
  },
});

async function deleteAll<T extends TableNames>(
  ctx: MutationCtx,
  table: T,
  rows: Doc<T>[],
): Promise<void> {
  for (const row of rows) await ctx.db.delete(table, row._id);
}

/** Apaga tudo da pessoa. O audit log é anonimizado depois, em lotes. */
export async function deleteAccount(ctx: MutationCtx, userId: Id<"users">): Promise<void> {
  const emails = await getNormalizedVerifiedEmails(ctx, userId);
  const byUser = <Q>(q: { eq: (f: "userId", v: Id<"users">) => Q }) => q.eq("userId", userId);

  // Apps onde a pessoa tem ou teve acesso: corta os tokens e avisa o app (back-channel).
  const grants = await ctx.db.query("grants").withIndex("by_user", byUser).collect();
  const access = await ctx.db.query("clientAccess").withIndex("by_user_client", byUser).collect();
  const refresh = await ctx.db.query("oidcRefreshTokens").withIndex("by_user", byUser).collect();
  const clientIds = new Set<Id<"clients">>([
    ...grants.map((g) => g.clientId),
    ...access.map((a) => a.clientId),
    ...refresh.map((r) => r.clientId),
  ]);
  for (const clientId of clientIds) {
    const gv = await bumpGrantVersion(ctx, userId, clientId);
    await scheduleBackchannelLogout(ctx, { userId, clientId, gv });
  }

  // Sessões do GateKey.
  const sessions = await ctx.runQuery(components.auth.public.listSessions, { userId });
  const sessionIds = sessions.map((s) => s.sessionId);
  if (sessionIds.length > 0) {
    await ctx.runMutation(components.auth.public.revokeSessions, { sessionIds });
    await revokeOidcBySessionIds(ctx, sessionIds, "account_deleted");
  }

  // Componentes de login. A senha não tem "apagar": troca por uma aleatória, e o hash antigo some.
  await ctx.runMutation(components.authEmail.verifiedEmails.deleteUser, { userId });
  await ctx.runMutation(components.authPasskey.registration.deleteUser, { userId });
  await ctx.runMutation(components.authGoogle.provider.deleteUser, { userId });
  await ctx.runMutation(components.authPassword.public._internal_dangerous_setPassword, {
    userId,
    password: `${crypto.randomUUID()}-${crypto.randomUUID()}`,
    minimumLength: 8,
  });

  // Tabelas do GateKey.
  for (const g of grants) await deleteGrant(ctx, g._id);
  await deleteAll(ctx, "clientAccess", access);
  await deleteAll(ctx, "oidcRefreshTokens", refresh);
  await deleteAll(
    ctx,
    "grantVersions",
    await ctx.db.query("grantVersions").withIndex("by_user_client", byUser).collect(),
  );
  const db = ctx.db;
  await deleteAll(
    ctx,
    "authSessionStates",
    await db.query("authSessionStates").withIndex("by_userId", byUser).collect(),
  );
  await deleteAll(
    ctx,
    "phoneLogins",
    await db.query("phoneLogins").withIndex("by_userId", byUser).collect(),
  );
  await deleteAll(
    ctx,
    "googleIdentities",
    await db.query("googleIdentities").withIndex("by_userId", byUser).collect(),
  );
  await deleteAll(
    ctx,
    "verifiedEmailOwners",
    await db.query("verifiedEmailOwners").withIndex("by_userId", byUser).collect(),
  );
  await deleteAll(
    ctx,
    "accountDeletionCodes",
    await db.query("accountDeletionCodes").withIndex("by_userId", byUser).collect(),
  );
  await deleteAll(
    ctx,
    "oidcSsoSessions",
    await db.query("oidcSsoSessions").withIndex("by_userId", byUser).collect(),
  );
  await deleteAll(ctx, "mfaTotp", await db.query("mfaTotp").withIndex("by_user", byUser).collect());
  await deleteAll(
    ctx,
    "mfaBackupCodes",
    await db.query("mfaBackupCodes").withIndex("by_user", byUser).collect(),
  );
  await deleteAll(
    ctx,
    "oidcUserBlocks",
    await db.query("oidcUserBlocks").withIndex("by_user", byUser).collect(),
  );
  await deleteAll(
    ctx,
    "tenantMembers",
    await db.query("tenantMembers").withIndex("by_user", byUser).collect(),
  );
  await deleteAll(
    ctx,
    "superAdmins",
    await db.query("superAdmins").withIndex("by_user", byUser).collect(),
  );
  await deleteAll(
    ctx,
    "userProfiles",
    await db.query("userProfiles").withIndex("by_user", byUser).collect(),
  );
  await deleteAll(
    ctx,
    "oidcConsents",
    await db.query("oidcConsents").withIndex("by_user_client", byUser).collect(),
  );
  await deleteAll(
    ctx,
    "notificationReads",
    await db.query("notificationReads").withIndex("by_user_notification", byUser).collect(),
  );

  // Preferências e fotos.
  const prefs = await ctx.db.query("userPrefs").withIndex("by_user_client", byUser).collect();
  for (const pref of prefs) {
    if (pref.photoStorageId) {
      const owners = await ctx.db
        .query("storageOwners")
        .withIndex("by_storageId", (q) => q.eq("storageId", pref.photoStorageId!))
        .collect();
      await deleteAll(ctx, "storageOwners", owners);
      await ctx.storage.delete(pref.photoStorageId);
    }
    await ctx.db.delete("userPrefs", pref._id);
  }

  // O que é guardado pelo e-mail: convites, importação antiga, e-mails retidos.
  for (const email of emails) {
    const byEmail = <Q>(q: { eq: (f: "email", v: string) => Q }) => q.eq("email", email);
    await deleteAll(
      ctx,
      "invites",
      await db.query("invites").withIndex("by_email_status", byEmail).collect(),
    );
    const tenantInvites = await db
      .query("tenantInvites")
      .withIndex("by_email_status", byEmail)
      .collect();
    for (const invite of tenantInvites) {
      const pending = await db
        .query("pendingAppAccess")
        .withIndex("by_invite_client", (q) => q.eq("inviteId", invite._id))
        .collect();
      for (const p of pending) await deletePendingAccess(ctx, p._id);
    }
    await deleteAll(ctx, "tenantInvites", tenantInvites);
    await deleteAll(
      ctx,
      "legacyImports",
      await db.query("legacyImports").withIndex("by_email", byEmail).collect(),
    );
    await deleteAll(
      ctx,
      "authEmailHolds",
      await db.query("authEmailHolds").withIndex("by_email", byEmail).collect(),
    );
  }

  await ctx.db.delete("users", userId);

  await recordAudit(ctx, {
    actor: { type: "system" },
    action: "account.deleted",
    target: { type: "user", id: userId },
  });
  if (emails.length > 0) {
    await ctx.scheduler.runAfter(0, internal.account.deletion.scrubAudit, {
      emails,
      cursor: null,
    });
  }
}

function scrub(value: unknown, emails: readonly string[]): unknown {
  if (typeof value === "string") {
    return emails.some((e) => value.toLowerCase().includes(e)) ? ANONYMOUS : value;
  }
  if (Array.isArray(value)) return value.map((item) => scrub(item, emails));
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, scrub(v, emails)]));
  }
  return value;
}

/** Tira o e-mail da pessoa excluída dos detalhes do audit log, em lotes. */
export const scrubAudit = internalMutation({
  args: { emails: v.array(v.string()), cursor: v.union(v.string(), v.null()) },
  handler: async (ctx, { emails, cursor }) => {
    const page = await ctx.db.query("auditLog").paginate({
      numItems: AUDIT_SCRUB_BATCH,
      cursor,
    } satisfies typeof paginationOptsValidator.type);
    for (const row of page.page) {
      if (row.details === undefined) continue;
      const before = JSON.stringify(row.details).toLowerCase();
      if (!emails.some((e) => before.includes(e))) continue;
      await ctx.db.patch("auditLog", row._id, { details: scrub(row.details, emails) });
    }
    if (!page.isDone) {
      await ctx.scheduler.runAfter(0, internal.account.deletion.scrubAudit, {
        emails,
        cursor: page.continueCursor,
      });
    }
  },
});
