import { defineTable } from "convex/server";
import { v } from "convex/values";

export const emailsTables = {
  /**
   * Redefinição de senha pedida pelo painel ou pelo MCP: o e-mail do Convex Auth fica retido
   * aqui até a chave do link chegar, para sair com a chave junto (não há navegador que pediu).
   */
  authEmailHolds: defineTable({
    /** E-mail do destinatário, em minúsculas. */
    email: v.string(),
    /** Argumentos do envio, guardados quando o Convex Auth tenta mandar. */
    mail: v.optional(v.any()),
    createdAt: v.number(),
  }).index("by_email", ["email"]),
};
