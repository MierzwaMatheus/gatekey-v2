// Todo e-mail do GateKey sai por aqui: os do Convex Auth (que vêm em inglês, sem modelo)
// são trocados pelo equivalente em pt-BR no modelo do GateKey antes de ir para o Resend.
import { v, type ObjectType } from "convex/values";
import { components } from "../_generated/api";
import { internalMutation, type MutationCtx } from "../_generated/server";
import { authEmailInPortuguese } from "./templates";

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
