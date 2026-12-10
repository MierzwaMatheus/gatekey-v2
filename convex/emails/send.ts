// Todo e-mail do GateKey sai por aqui: os do Convex Auth (que vêm em inglês, sem modelo)
// são trocados pelo equivalente em pt-BR no modelo do GateKey antes de ir para o Resend.
import { v } from "convex/values";
import { components } from "../_generated/api";
import { internalMutation } from "../_generated/server";
import { authEmailInPortuguese } from "./templates";

/** Mesmos argumentos do `sendEmail` do componente Resend, para o Convex Auth chamar no lugar dele. */
export const authSend = internalMutation({
  args: {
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
  },
  handler: async (ctx, args) => {
    const mail =
      args.subject !== undefined && args.text !== undefined && args.html === undefined
        ? authEmailInPortuguese(args.subject, args.text)
        : null;
    return await ctx.runMutation(components.resend.lib.sendEmail, {
      ...args,
      ...(mail ? { subject: mail.subject, html: mail.html, text: mail.text } : {}),
    });
  },
});
