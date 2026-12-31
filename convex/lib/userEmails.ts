// E-mails do usuário, num lugar só. Eles vivem no componente `authEmail` do Convex Auth
// (T4) e só existem lá depois de verificados; a tabela `users` não tem e-mail.
import { components } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { foldEmail, normalizeEmail } from "./emails";
import { isLookupReady } from "./lookupState";

export type VerifiedEmail = { email: string; isPrimary: boolean };

/** Todos os e-mails verificados da conta (vazio se não houver). */
export async function getVerifiedEmails(
  ctx: QueryCtx,
  userId: Id<"users">,
): Promise<VerifiedEmail[]> {
  const fromAuth = await ctx.runQuery(components.authEmail.verifiedEmails.getEmails, { userId });
  const google = await getGoogleEmails(ctx, userId);
  const seen = new Set(fromAuth.map((e) => normalizeEmail(e.email)));
  const extra = google
    .filter((email) => !seen.has(email))
    .map((email, i) => ({ email, isPrimary: fromAuth.length === 0 && i === 0 }));
  return [...fromAuth, ...extra];
}

/** E-mails das contas Google ligadas (#28), já normalizados. */
async function getGoogleEmails(ctx: QueryCtx, userId: Id<"users">): Promise<string[]> {
  const rows = await ctx.db
    .query("googleIdentities")
    .withIndex("by_userId", (q) => q.eq("userId", userId))
    .collect();
  return rows.map((r) => r.email);
}

/** E-mail principal verificado, ou `null`. É o que se mostra como nome do usuário. */
export async function getPrimaryEmail(ctx: QueryCtx, userId: Id<"users">): Promise<string | null> {
  const primary = await ctx.runQuery(components.authEmail.verifiedEmails.getPrimaryEmail, {
    userId,
  });
  if (primary !== null) return primary;
  // Conta só com Google: o e-mail do Google faz as vezes de principal.
  return (await getGoogleEmails(ctx, userId))[0] ?? null;
}

/** E-mails verificados normalizados (como os convites guardam), sem repetição. */
export async function getNormalizedVerifiedEmails(
  ctx: QueryCtx,
  userId: Id<"users">,
): Promise<string[]> {
  const emails = await getVerifiedEmails(ctx, userId);
  return [...new Set(emails.map((e) => normalizeEmail(e.email)))];
}

/** Teto da leitura antiga, que só roda enquanto o índice não está preenchido. */
const SCAN_LIMIT = 5000;

/**
 * Usuário com este e-mail verificado (qualquer um, principal ou não), ou null.
 *
 * Acha por índice (`googleIdentities` e `verifiedEmailOwners`). A linha do índice é só uma
 * pista: vale apenas se o e-mail ainda está entre os verificados da conta, então uma linha
 * velha nunca associa alguém a um e-mail que não é dele.
 */
export async function findUserIdByEmail(
  ctx: QueryCtx,
  email: string,
  { scanLimit = SCAN_LIMIT }: { scanLimit?: number } = {},
): Promise<Id<"users"> | null> {
  const normalized = normalizeEmail(email);
  const google = await ctx.db
    .query("googleIdentities")
    .withIndex("by_email", (q) => q.eq("email", normalized))
    .first();
  if (google !== null) return google.userId;

  const isOwner = async (userId: Id<"users">) =>
    (await getNormalizedVerifiedEmails(ctx, userId)).includes(normalized);
  for await (const row of ctx.db
    .query("verifiedEmailOwners")
    .withIndex("by_email", (q) => q.eq("email", normalized))) {
    if ((await ctx.db.get("users", row.userId)) && (await isOwner(row.userId))) return row.userId;
  }
  if (await isLookupReady(ctx, "verifiedEmails")) return null;

  if (scanLimit <= 0) return null;
  for (const user of await ctx.db.query("users").take(scanLimit)) {
    if (await isOwner(user._id)) return user._id;
  }
  return null;
}

/** Põe no índice o e-mail de uma conta, se ainda não estiver lá. */
export async function addEmailOwner(ctx: MutationCtx, userId: Id<"users">, email: string) {
  const rows = await ownerRows(ctx, userId);
  if (!rows.some((r) => r.email === email)) {
    await ctx.db.insert("verifiedEmailOwners", { email, userId });
  }
}

async function ownerRows(ctx: QueryCtx, userId: Id<"users">) {
  return await ctx.db
    .query("verifiedEmailOwners")
    .withIndex("by_userId", (q) => q.eq("userId", userId))
    .collect();
}

/**
 * Deixa o índice igual aos e-mails que o `authEmail` tem da conta. Chame na mesma transação de
 * tudo que muda esses e-mails. `keepExtra` (preenchimento) só acrescenta: não apaga a pista de
 * uma conta importada cujo e-mail ainda vai entrar no componente. O e-mail do Google não entra:
 * `googleIdentities` já tem índice próprio.
 */
export async function syncEmailOwners(
  ctx: MutationCtx,
  userId: Id<"users">,
  { keepExtra = false }: { keepExtra?: boolean } = {},
): Promise<void> {
  const verified = await ctx.runQuery(components.authEmail.verifiedEmails.getEmails, { userId });
  const wanted = new Set(verified.map((e) => foldEmail(e.email)));
  for (const row of await ownerRows(ctx, userId)) {
    if (!wanted.delete(row.email) && !keepExtra) {
      await ctx.db.delete("verifiedEmailOwners", row._id);
    }
  }
  for (const email of wanted) await ctx.db.insert("verifiedEmailOwners", { email, userId });
}
