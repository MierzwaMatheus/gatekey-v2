// E-mails do usuário, num lugar só. Eles vivem no componente `authEmail` do Convex Auth
// (T4) e só existem lá depois de verificados; a tabela `users` não tem e-mail.
import { components } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { normalizeEmail } from "./emails";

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

/** Usuário com este e-mail verificado (qualquer um, principal ou não), ou null. */
export async function findUserIdByEmail(ctx: QueryCtx, email: string): Promise<Id<"users"> | null> {
  const normalized = normalizeEmail(email);
  const google = await ctx.db
    .query("googleIdentities")
    .withIndex("by_email", (q) => q.eq("email", normalized))
    .first();
  if (google !== null) return google.userId;
  for (const user of await ctx.db.query("users").take(5000)) {
    if ((await getNormalizedVerifiedEmails(ctx, user._id)).includes(normalized)) return user._id;
  }
  return null;
}
