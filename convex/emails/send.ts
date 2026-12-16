// Todo e-mail do GateKey sai por aqui: os do Convex Auth (que vêm em inglês, sem modelo)
// são trocados pelo equivalente em pt-BR no modelo do GateKey antes de ir para o Resend.
import { v, type ObjectType } from "convex/values";
import { components } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { env, internalMutation, type MutationCtx } from "../_generated/server";
import { accountDeletionCodeEmail, authEmailInPortuguese, mfaLockedEmail } from "./templates";
import { getPrimaryEmail } from "../lib/userEmails";

const authSendArgs = {
  options: v.any(),
  from: v.string(),
  to: v.array(v.string()),
  cc: v.optional(v.array(v.string())),
  bcc: v.optional(v.array(v.string())),
  subject: v.optional(v.string()),
  html: v.optional(v.string()),
  text: v.optional(v.string()),
  template: v.optional(v.any()),
  replyTo: v.optional(v.array(v.string())),
  headers: v.optional(v.array(v.object({ name: v.string(), value: v.string() }))),
  idempotencyKey: v.optional(v.string()),
};
type AuthSendArgs = ObjectType<typeof authSendArgs>;

/** Mesmos argumentos do `sendEmail` do componente Resend, para o Convex Auth chamar no lugar dele. */
export const authSend = internalMutation({
  args: authSendArgs,
  handler: async (ctx, args) => {
    // Redefinição pedida pelo painel: retém até `releaseHeldReset` pôr a chave no link.
    const to = args.to[0]?.toLowerCase();
    if (to && args.to.length === 1) {
      const hold = await ctx.db
        .query("authEmailHolds")
        .withIndex("by_email", (q) => q.eq("email", to))
        .first();
      if (hold && hold.mail === undefined) {
        await ctx.db.patch(hold._id, { mail: args });
        return null;
      }
    }
    return await deliver(ctx, args);
  },
});

async function deliver(ctx: MutationCtx, args: AuthSendArgs) {
  const mail =
    args.subject !== undefined && args.text !== undefined && args.html === undefined
      ? authEmailInPortuguese(args.subject, args.text)
      : null;
  return await ctx.runMutation(components.resend.lib.sendEmail, {
    ...args,
    ...(mail ? { subject: mail.subject, html: mail.html, text: mail.text } : {}),
  });
}

/** Antes de pedir a redefinição pelo painel: o próximo e-mail para este endereço fica retido. */
export const holdNextAuthEmail = internalMutation({
  args: { email: v.string() },
  handler: async (ctx, { email }) => {
    await ctx.db.insert("authEmailHolds", { email: email.toLowerCase(), createdAt: Date.now() });
  },
});

/**
 * Solta o e-mail retido com a chave no link (`#s=`: fica no navegador, não vai ao servidor).
 * Sem chave (pedido recusado), só descarta a retenção.
 */
export const releaseHeldAuthEmail = internalMutation({
  args: { email: v.string(), browserSecret: v.optional(v.string()) },
  handler: async (ctx, { email, browserSecret }): Promise<boolean> => {
    const holds = await ctx.db
      .query("authEmailHolds")
      .withIndex("by_email", (q) => q.eq("email", email.toLowerCase()))
      .collect();
    let sent = false;
    for (const hold of holds) {
      await ctx.db.delete(hold._id);
      if (sent || !browserSecret || hold.mail === undefined) continue;
      const mail = hold.mail as AuthSendArgs;
      const withSecret = (body?: string) =>
        body?.replace(URL_IN_TEXT, (url) => `${url}#s=${encodeURIComponent(browserSecret)}`);
      await deliver(ctx, { ...mail, text: withSecret(mail.text), html: withSecret(mail.html) });
      sent = true;
    }
    return sent;
  },
});

/** O link do Convex Auth no corpo do e-mail (até o primeiro espaço). */
const URL_IN_TEXT = /https?:\/\/[^\s"'<]+/;

/** Avisa o dono da conta que o MFA foi bloqueado. Sem e-mail verificado, não manda nada. */
export async function sendMfaLockedEmail(
  ctx: MutationCtx,
  userId: Id<"users">,
  lockedUntil: number,
): Promise<void> {
  const to = await getPrimaryEmail(ctx, userId);
  if (!to) return;
  const siteUrl = env.SITE_URL ?? "http://localhost:5173";
  const mail = mfaLockedEmail({ lockedUntil, resetLink: `${siteUrl}/reset-password` });
  await ctx.runMutation(components.resend.lib.sendEmail, {
    options: {
      apiKey: env.RESEND_API_KEY ?? "re_dev_placeholder",
      testMode: false,
      initialBackoffMs: 30000,
      retryAttempts: 5,
    },
    from: `${env.SENDER_NAME ?? "GateKey"} <${env.SENDER_EMAIL ?? "auth@mmlo.app"}>`,
    to: [to],
    subject: mail.subject,
    html: mail.html,
    text: mail.text,
  });
}

/** Manda o código de exclusão da conta (#29) para o e-mail que a pessoa digitou. */
export async function sendAccountDeletionCodeEmail(
  ctx: MutationCtx,
  to: string,
  code: string,
  expiresAt: number,
): Promise<void> {
  const mail = accountDeletionCodeEmail({ code, expiresAt });
  await ctx.runMutation(components.resend.lib.sendEmail, {
    options: {
      apiKey: env.RESEND_API_KEY ?? "re_dev_placeholder",
      testMode: false,
      initialBackoffMs: 30000,
      retryAttempts: 5,
    },
    from: `${env.SENDER_NAME ?? "GateKey"} <${env.SENDER_EMAIL ?? "auth@mmlo.app"}>`,
    to: [to],
    subject: mail.subject,
    html: mail.html,
    text: mail.text,
  });
}
