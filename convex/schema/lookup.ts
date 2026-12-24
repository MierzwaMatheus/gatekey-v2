import { defineTable } from "convex/server";
import { v } from "convex/values";

/** Índices de apoio: tabelas derivadas, que dá para reconstruir a partir das tabelas de origem. */
export const lookupKind = v.union(
  v.literal("verifiedEmails"),
  v.literal("grants"),
  v.literal("pendingAccess"),
);

export const lookupTables = {
  /**
   * Dono de cada e-mail verificado do componente `authEmail` (ele não tem busca por e-mail que
   * sirva em query). É só uma pista: quem lê confere o e-mail no componente antes de confiar.
   */
  verifiedEmailOwners: defineTable({
    /** Normalizado (`normalizeEmail`). */
    email: v.string(),
    userId: v.id("users"),
  })
    .index("by_email", ["email"])
    .index("by_userId", ["userId"]),

  /** Uma linha por entidade citada num grant (sem repetir). Só `lib/accessStore.ts` escreve. */
  grantEntities: defineTable({
    clientId: v.id("clients"),
    entityId: v.id("entities"),
    userId: v.id("users"),
    grantId: v.id("grants"),
  })
    .index("by_client_entity_user", ["clientId", "entityId", "userId"])
    .index("by_grant", ["grantId"]),

  /** O mesmo para os acessos guardados de um convidado. Só `lib/accessStore.ts` escreve. */
  pendingAccessEntities: defineTable({
    clientId: v.id("clients"),
    entityId: v.id("entities"),
    inviteId: v.id("tenantInvites"),
    accessId: v.id("pendingAppAccess"),
  })
    .index("by_client_entity_invite", ["clientId", "entityId", "inviteId"])
    .index("by_access", ["accessId"]),

  /**
   * Preenchimento de cada índice com o que já existia. Sem `completedAt`, quem busca usa a
   * leitura antiga como reserva.
   */
  lookupBackfills: defineTable({
    kind: lookupKind,
    cursor: v.union(v.string(), v.null()),
    processed: v.number(),
    completedAt: v.optional(v.number()),
  }).index("by_kind", ["kind"]),
};
