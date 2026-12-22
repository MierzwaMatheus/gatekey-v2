import { defineTable } from "convex/server";
import { v } from "convex/values";

/**
 * Login do computador liberado pelo celular (#31). O celular prova a passkey e recebe um código
 * de uso único; o computador digita o código e ganha um segredo só dele; o celular vê o aparelho,
 * escolhe o tempo e aprova; o computador troca o segredo pela sessão. Só hashes no banco.
 */
export const phoneLoginTables = {
  phoneLogins: defineTable({
    userId: v.id("users"),
    /** Sessão do celular que gerou o código: só ela aprova. */
    phoneSessionId: v.string(),
    codeHash: v.string(),
    browserHash: v.optional(v.string()),
    /** Aparelho que digitou o código (ex.: "Chrome no Windows"). */
    device: v.optional(v.string()),
    status: v.union(
      v.literal("waiting"),
      v.literal("claimed"),
      v.literal("approved"),
      v.literal("denied"),
      v.literal("completed"),
    ),
    /** Tempo escolhido no celular; `null` = "Meu computador" (sessão normal). */
    minutes: v.optional(v.union(v.number(), v.null())),
    /** Prazo da etapa atual: muda a cada passo. */
    expiresAt: v.number(),
    createdAt: v.number(),
  })
    .index("by_codeHash", ["codeHash"])
    .index("by_browserHash", ["browserHash"])
    .index("by_userId", ["userId"])
    .index("by_expiresAt", ["expiresAt"]),
};
