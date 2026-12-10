import { defineTable } from "convex/server";
import { v } from "convex/values";
import { actor } from "../lib/validators";
import { notificationAudience } from "./notifications";

/** Tema escolhido pelo usuário (#22). */
export const themePreference = v.union(v.literal("light"), v.literal("dark"), v.literal("system"));

export const userPrefsTables = {
  /**
   * Preferências do usuário (#22), portadas do `packages/user-prefs`: o usuário do Keycloak vira o
   * usuário do GateKey (`users`). Sem `clientId` = preferências globais (valem nos clients
   * `shared` e na central). Com `clientId` = preferências próprias de um client `own`; campo
   * vazio cai no global. Nome e foto também alimentam `profile.name`/`profile.picture` do token.
   */
  userPrefs: defineTable({
    userId: v.id("users"),
    clientId: v.optional(v.id("clients")),
    name: v.optional(v.string()),
    photoStorageId: v.optional(v.id("_storage")),
    theme: v.optional(themePreference),
    /** Cor de destaque `#rrggbb`. */
    accentColor: v.optional(v.string()),
    updatedAt: v.number(),
  })
    .index("by_user_client", ["userId", "clientId"])
    .index("by_photoStorageId", ["photoStorageId"]),

  /** Registro de posse de arquivos de foto no storage para evitar apropriação/remoção cruzada. */
  storageOwners: defineTable({
    storageId: v.id("_storage"),
    userId: v.id("users"),
    createdAt: v.number(),
  }).index("by_storageId", ["storageId"]),

  /**
   * Novidades ("what's new") exibidas em carrossel no app (`WhatsNew`). Uma novidade é de um
   * client (o `targetApps` da origem virou o client) e tem o mesmo público das notificações
   * (#22, #23): todos com grant, usuários escolhidos ou por perfil/escopo.
   */
  announcements: defineTable({
    tenantId: v.id("tenants"),
    clientId: v.id("clients"),
    title: v.string(),
    description: v.string(),
    link: v.optional(v.string()),
    imageStorageIds: v.array(v.id("_storage")),
    audience: notificationAudience,
    /** Depois disso a novidade deixa de ser exibida. */
    expiresAt: v.number(),
    createdAt: v.number(),
    updatedAt: v.optional(v.number()),
    createdBy: actor,
  }).index("by_client_expiresAt", ["clientId", "expiresAt"]),

  /** Leitura de novidade por usuário: existe linha = vista. */
  announcementReads: defineTable({
    announcementId: v.id("announcements"),
    clientId: v.id("clients"),
    userId: v.id("users"),
    readAt: v.number(),
  })
    .index("by_user_announcement", ["userId", "announcementId"])
    .index("by_announcement", ["announcementId"]),
};
