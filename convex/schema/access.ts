import { defineTable } from "convex/server";
import { v } from "convex/values";
import { actor } from "../lib/validators";

/** Valor de dimensão num grant ou convite: uma entidade por dimensão. */
export const dimensionValue = v.object({
  dimension: v.string(),
  entityId: v.id("entities"),
});

/** Permissão do app (ex.: "pedidos:write", "homologacao"). Vai no token em `permissions`. */
export const accessPermission = v.object({
  key: v.string(),
  description: v.optional(v.string()),
  /** Só pode ser marcada junto com esta outra (cadeia: gestor → editor → homologacao). */
  requires: v.optional(v.string()),
});

/** Formato antigo: escopo. Só para os documentos que a migração ainda vai converter. */
const legacyAccessKeyed = v.object({ key: v.string(), description: v.optional(v.string()) });

/** Formato antigo: modificador. Só para os documentos que a migração ainda vai converter. */
const legacyAccessModifier = v.object({
  key: v.string(),
  description: v.optional(v.string()),
  requires: v.optional(v.string()),
});

/** Perfil (nível de acesso) do app. */
/**
 * Texto próprio do convite: "<sender> te convidou para <purpose>". No perfil, aceita
 * `{dimension.<chave>.name}`; no convite, já está com o nome da entidade.
 */
export const invitePresentation = v.object({ sender: v.string(), purpose: v.string() });

export const accessProfile = v.object({
  key: v.string(),
  name: v.optional(v.string()),
  description: v.optional(v.string()),
  /** Dimensões exigidas no grant. Perfil sem dimensão vale para o app inteiro. */
  dimensions: v.array(v.string()),
  /** Dimensões que aceitam várias entidades num mesmo grant (ex.: vários departamentos). */
  multiple: v.optional(v.array(v.string())),
  /** Permissões que este perfil aceita. Ausente ou vazia = todas as do app. */
  permissions: v.optional(v.array(v.string())),
  /** Permissões que vêm marcadas no grant (subconjunto das aceitas). */
  defaultPermissions: v.optional(v.array(v.string())),
  /** Não convive com outro grant no app. Ausente = exclusivo só se não tiver dimensão. */
  exclusive: v.optional(v.boolean()),
  /** O app nunca pode ficar sem ninguém neste perfil (ex.: root). */
  atLeastOne: v.optional(v.boolean()),
  /** Quem tem este perfil gerencia as pessoas deste app (painel, MCP e API). */
  managesUsers: v.optional(v.boolean()),
  /** Convite deste perfil sai em nome do app (ex.: cliente final). Ausente = texto padrão. */
  invite: v.optional(invitePresentation),
  /** Formato antigo (migração converte em `permissions`). */
  modifiers: v.optional(v.array(v.string())),
  /** Formato antigo (migração converte em `defaultPermissions`). */
  defaultScopes: v.optional(v.array(v.string())),
});

/** Dimensão: escolha de entidade do tenant (ex.: empresa, departamento). */
export const accessDimension = v.object({
  key: v.string(),
  name: v.optional(v.string()),
  /** Tipo principal. Sem `entityTypes`, é o único aceito. */
  entityType: v.string(),
  /** Tipos aceitos na dimensão (ex.: área ou departamento); inclui `entityType`. */
  entityTypes: v.optional(v.array(v.string())),
  /** A entidade desta dimensão tem de descender da entidade da dimensão citada. */
  dependsOn: v.optional(v.string()),
  /** Trava: a entidade tem de estar dentro de uma destas (ou ser uma delas). */
  within: v.optional(v.array(v.id("entities"))),
});

/** O JSON de acesso de um app (#7, #8, #26), como entra na API. */
export const accessSchemaFields = {
  profiles: v.array(accessProfile),
  permissions: v.array(accessPermission),
  dimensions: v.array(accessDimension),
};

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
    .index("by_parent", ["parentId"])
    .index("by_tenant_parent", ["tenantId", "parentId"]),

  /** O que um client sabe conceder (#7, #8). Um por client. */
  accessSchemas: defineTable({
    tenantId: v.id("tenants"),
    clientId: v.id("clients"),
    profiles: accessSchemaFields.profiles,
    dimensions: accessSchemaFields.dimensions,
    /** Opcional só até a migração converter os documentos antigos. */
    permissions: v.optional(accessSchemaFields.permissions),
    /** Formato antigo, removido depois da migração. */
    scopes: v.optional(v.array(legacyAccessKeyed)),
    /** Formato antigo, removido depois da migração. */
    modifiers: v.optional(v.array(legacyAccessModifier)),
    /** Sobe a cada alteração. */
    version: v.number(),
  }).index("by_client", ["clientId"]),

  /** Acesso de um usuário a um client. Vários por usuário (#7). */
  grants: defineTable({
    tenantId: v.id("tenants"),
    clientId: v.id("clients"),
    userId: v.id("users"),
    profile: v.string(),
    /** Opcional só até a migração converter os documentos antigos. */
    permissions: v.optional(v.array(v.string())),
    /** Formato antigo, removido depois da migração. */
    scopes: v.optional(v.array(v.string())),
    /** Formato antigo, removido depois da migração. */
    modifiers: v.optional(v.array(v.string())),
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
   * Convite para o tenant (#26): a pessoa aparece como convidada na tela de usuários
   * e os acessos dela em cada app ficam em `pendingAppAccess` até o aceite.
   */
  tenantInvites: defineTable({
    tenantId: v.id("tenants"),
    /** E-mail normalizado. */
    email: v.string(),
    name: v.optional(v.string()),
    tokenHash: v.string(),
    status: v.union(
      v.literal("pending"),
      v.literal("accepted"),
      v.literal("revoked"),
      v.literal("expired"),
    ),
    expiresAt: v.number(),
    invitedBy: v.optional(v.id("users")),
    /** Texto do perfil na hora do envio; a página do convite mostra o mesmo do e-mail. */
    presentation: v.optional(invitePresentation),
    acceptedBy: v.optional(v.id("users")),
    acceptedAt: v.optional(v.number()),
  })
    .index("by_tokenHash", ["tokenHash"])
    .index("by_tenant_status", ["tenantId", "status"])
    .index("by_email_status", ["email", "status"]),

  /** Acessos de um convidado num app, já validados, aplicados no aceite. */
  pendingAppAccess: defineTable({
    tenantId: v.id("tenants"),
    inviteId: v.id("tenantInvites"),
    clientId: v.id("clients"),
    grants: v.array(
      v.object({
        profile: v.string(),
        permissions: v.optional(v.array(v.string())),
        /** Formato antigo, removido depois da migração. */
        scopes: v.optional(v.array(v.string())),
        modifiers: v.optional(v.array(v.string())),
        dimensions: v.array(dimensionValue),
      }),
    ),
  })
    .index("by_invite_client", ["inviteId", "clientId"])
    .index("by_client", ["clientId"])
    .index("by_client_invite", ["clientId", "inviteId"]),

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
    /** Opcional só até a migração converter os documentos antigos. */
    permissions: v.optional(v.array(v.string())),
    /** Formato antigo, removido depois da migração. */
    scopes: v.optional(v.array(v.string())),
    /** Formato antigo, removido depois da migração. */
    modifiers: v.optional(v.array(v.string())),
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
