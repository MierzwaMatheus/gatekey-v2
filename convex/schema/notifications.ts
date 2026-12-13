import { defineTable } from "convex/server";
import { v } from "convex/values";
import { actor } from "../lib/validators";

/** Público (#22, #23): sempre dentro do client de origem; só quem tem grant nele. */
export const notificationAudience = v.union(
  v.object({ kind: v.literal("all") }),
  v.object({ kind: v.literal("users"), userIds: v.array(v.id("users")) }),
  v.object({
    kind: v.literal("grants"),
    /** Bate se QUALQUER grant do usuário tem um destes perfis... */
    profiles: v.array(v.string()),
    /** ...ou uma destas permissões. Opcional só até a migração. */
    permissions: v.optional(v.array(v.string())),
    /** Formato antigo, removido depois da migração. */
    scopes: v.optional(v.array(v.string())),
  }),
);

export const notificationsTables = {
  /**
   * Notificação publicada por um app (Management API) ou pelo painel. O público é guardado como
   * regra e resolvido na leitura (T15) com `userMatchesAudience`, então quem ganha grant depois
   * também a vê e não há uma linha por destinatário.
   */
  notifications: defineTable({
    tenantId: v.id("tenants"),
    /** App de origem (client dono da notificação). */
    clientId: v.id("clients"),
    title: v.string(),
    body: v.string(),
    link: v.optional(v.string()),
    audience: notificationAudience,
    createdAt: v.number(),
    createdBy: actor,
  }).index("by_client_createdAt", ["clientId", "createdAt"]),

  /** Leitura por usuário: existe linha = lida. */
  notificationReads: defineTable({
    notificationId: v.id("notifications"),
    clientId: v.id("clients"),
    userId: v.id("users"),
    readAt: v.number(),
  })
    .index("by_user_notification", ["userId", "notificationId"])
    .index("by_user_client", ["userId", "clientId"]),
};
