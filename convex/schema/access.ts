import { defineTable } from "convex/server";
import { v } from "convex/values";
import { actor } from "../lib/validators";

/** Valor de dimensão num grant ou convite: uma entidade por dimensão. */
export const dimensionValue = v.object({
  dimension: v.string(),
  entityId: v.id("entities"),
});

export const accessTables = {
  /** Tipos de entidade declarados pelo tenant (ex.: regional, loja). */
  entityTypes: defineTable({
    tenantId: v.id("tenants"),
    key: v.string(),
    name: v.string(),
  }).index("by_tenant_key", ["tenantId", "key"]),

  /** Entidades do tenant (#8). Hierarquia livre por `parentId`. */
  entities: defineTable({
    tenantId: v.id("tenants"),
    /** `key` de um entityType do mesmo tenant. */
    type: v.string(),
    name: v.string(),
    parentId: v.optional(v.id("entities")),
    /** Id do registro no app (o que o app reconhece); único por tenant+tipo. */
    externalId: v.optional(v.string()),
  })
    .index("by_tenant_type", ["tenantId", "type"])
    .index("by_tenant_type_externalId", ["tenantId", "type", "externalId"])
    .index("by_parent", ["parentId"]),

  /** O que um client sabe conceder (#7, #8). Um por client. */
  accessSchemas: defineTable({
    tenantId: v.id("tenants"),
    clientId: v.id("clients"),
    profiles: v.array(
      v.object({
        key: v.string(),
        name: v.optional(v.string()),
        description: v.optional(v.string()),
        /** Dimensões exigidas no grant. Vazio = perfil exclusivo. */
        dimensions: v.array(v.string()),
        /** Modificadores que este perfil aceita. Ausente = todos os do client. */
        modifiers: v.optional(v.array(v.string())),
      }),
    ),
    scopes: v.array(v.object({ key: v.string(), description: v.optional(v.string()) })),
    modifiers: v.array(v.object({ key: v.string(), description: v.optional(v.string()) })),
    dimensions: v.array(
      v.object({
        key: v.string(),
        name: v.optional(v.string()),
        entityType: v.string(),
        /** A entidade desta dimensão tem de descender da entidade da dimensão citada. */
        dependsOn: v.optional(v.string()),
      }),
    ),
    /** Sobe a cada alteração. */
    version: v.number(),
  }).index("by_client", ["clientId"]),

  /** Acesso de um usuário a um client. Vários por usuário (#7). */
  grants: defineTable({
    tenantId: v.id("tenants"),
    clientId: v.id("clients"),
    userId: v.id("users"),
    profile: v.string(),
    scopes: v.array(v.string()),
    modifiers: v.array(v.string()),
    dimensions: v.array(dimensionValue),
  })
    .index("by_user_client", ["userId", "clientId"])
    .index("by_client_user", ["clientId", "userId"])
    .index("by_user", ["userId"])
    .index("by_tenant", ["tenantId"]),

  /** Versão dos grants de um usuário num client: claim `gv` do token. */
  grantVersions: defineTable({
    userId: v.id("users"),
    clientId: v.id("clients"),
    gv: v.number(),
  }).index("by_user_client", ["userId", "clientId"]),

  /**
   * Situação do usuário no client (#6): pendente (cadastro `open` sem defaultProfile
   * esperando o admin), aprovado (já recebeu grant alguma vez) ou recusado.
   * Aprovado sem grant = acesso revogado: o cadastro aberto não concede de novo.
   */
  clientAccess: defineTable({
    tenantId: v.id("tenants"),
    clientId: v.id("clients"),
    userId: v.id("users"),
    status: v.union(v.literal("pending"), v.literal("approved"), v.literal("rejected")),
    requestedAt: v.optional(v.number()),
    decidedAt: v.optional(v.number()),
    decidedBy: v.optional(actor),
    reason: v.optional(v.string()),
  })
    .index("by_user_client", ["userId", "clientId"])
    .index("by_client_status", ["clientId", "status"])
    .index("by_tenant", ["tenantId"]),

  /**
   * Convites (#6). Ao aceitar: se a conta já existe, só vira grant; se não, a conta
   * é criada no cadastro e depois vira grant. Fluxo de aceite é da T7.
   */
  invites: defineTable({
    tenantId: v.id("tenants"),
    clientId: v.id("clients"),
    /** E-mail normalizado (minúsculas, sem espaços). */
    email: v.string(),
    profile: v.string(),
    scopes: v.array(v.string()),
    modifiers: v.array(v.string()),
    dimensions: v.array(dimensionValue),
    /** Hash do token do link; o token em claro só vai no e-mail. */
    tokenHash: v.string(),
    status: v.union(
      v.literal("pending"),
      v.literal("accepted"),
      v.literal("revoked"),
      v.literal("expired"),
    ),
    expiresAt: v.number(),
    invitedBy: v.optional(v.id("users")),
    acceptedBy: v.optional(v.id("users")),
    acceptedAt: v.optional(v.number()),
  })
    .index("by_tokenHash", ["tokenHash"])
    .index("by_client_email", ["clientId", "email"])
    .index("by_email_status", ["email", "status"])
    .index("by_client_status_expiresAt", ["clientId", "status", "expiresAt"])
    .index("by_status_expiresAt", ["status", "expiresAt"]),
};
