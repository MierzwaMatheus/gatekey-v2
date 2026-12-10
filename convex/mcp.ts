import { McpServer, tool } from "@convex-dev/mcp";
import type { ActionCtx } from "./_generated/server";
import { ConvexError, v } from "convex/values";
import { components, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { SITE_URL } from "./auth";
import { userActor } from "./admin/auth";
import { generateClientSecret, hashClientSecret } from "./lib/clientSecret";
import { grantInput } from "./lib/grantInput";
import {
  actor as actorValidator,
  branding,
  clientSessionConfig,
  clientType,
  mapper,
  mfaPolicy,
  sessionConfigPatch,
  signupMode,
  userPrefsMode,
} from "./lib/validators";

const keyed = v.object({ key: v.string(), description: v.optional(v.string()) });

function requireConfirm(confirm: boolean, actionLabel: string): void {
  if (confirm !== true) {
    throw new ConvexError(
      `Confirmação obrigatória: informe confirm: true para ${actionLabel}.`,
    );
  }
}

function paginationOpts(numItems?: number, cursor?: string | null) {
  return {
    numItems: Math.min(Math.max(numItems ?? 50, 1), 200),
    cursor: cursor ?? null,
  };
}

export const mcp: McpServer = new McpServer(components.mcp, {
  name: "gatekey-admin",
  title: "GateKey Root MCP",
  version: "1.0.0",
  instructions:
    "Servidor MCP administrativo do GateKey. Todas as operações respeitam a autorização do usuário autenticado (super admin ou admin do tenant). Operações destrutivas ou de revogação exigem confirm: true.",
  consentUrl: `${SITE_URL}/connect`,
  scopes: {
    "admin:read":
      "Consultar tenants, clients, accessSchema, entidades, grants, convites, acessos pendentes, audit log e chaves de assinatura",
    "admin:write":
      "Criar e alterar tenants, clients, accessSchema, entidades, grants, convites, acessos pendentes e retenção do audit log",
  },
  tools: {
    // ---- Tenants ------------------------------------------------------------
    tenants_me: tool({
      description:
        "Retorna o ID do usuário autenticado no GateKey e se ele possui privilégio de super admin.",
      args: {},
      annotations: { readOnlyHint: true },
      scope: "admin:read",
      handler: async (ctx, _args, user) =>
        await ctx.runQuery(internal.mcpOps.tenantsMe, {
          userId: user.userId as Id<"users">,
        }),
    }),

    tenants_list: tool({
      description:
        "Lista os tenants que o usuário administra (super admin vê todos os tenants).",
      args: {},
      annotations: { readOnlyHint: true },
      scope: "admin:read",
      handler: async (ctx, _args, user) =>
        await ctx.runQuery(internal.mcpOps.tenantsList, {
          userId: user.userId as Id<"users">,
        }),
    }),

    tenants_create: tool({
      description:
        "Cria um novo tenant no GateKey (restrito a super admin). Grava no audit log.",
      args: {
        slug: v.string(),
        name: v.string(),
        branding: v.optional(branding),
        mfaPolicy: v.optional(mfaPolicy),
        sessionDefaults: v.optional(sessionConfigPatch),
      },
      scope: "admin:write",
      handler: async (ctx, args, user) => ({
        tenantId: await ctx.runMutation(internal.mcpOps.tenantsCreate, {
          userId: user.userId as Id<"users">,
          ...args,
        }),
      }),
    }),

    tenants_update: tool({
      description:
        "Atualiza nome, branding, política de MFA ou padrões de sessão de um tenant (admin do tenant ou super admin).",
      args: {
        tenantId: v.id("tenants"),
        name: v.optional(v.string()),
        branding: v.optional(branding),
        mfaPolicy: v.optional(mfaPolicy),
        sessionDefaults: v.optional(sessionConfigPatch),
      },
      scope: "admin:write",
      handler: async (ctx, args, user) => ({
        tenantId: await ctx.runMutation(internal.mcpOps.tenantsUpdate, {
          userId: user.userId as Id<"users">,
          ...args,
        }),
      }),
    }),

    // ---- Clients ------------------------------------------------------------
    clients_list: tool({
      description:
        "Lista os clients de um tenant sem expor secretHash (informa apenas hasSecret).",
      args: { tenantId: v.id("tenants") },
      annotations: { readOnlyHint: true },
      scope: "admin:read",
      handler: async (ctx, args, user) =>
        await ctx.runQuery(internal.mcpOps.clientsListByTenant, {
          userId: user.userId as Id<"users">,
          tenantId: args.tenantId,
        }),
    }),

    clients_create: tool({
      description:
        "Cria um client OIDC/OAuth num tenant. Se for confidential, gera e retorna o secret em claro uma única vez.",
      args: {
        tenantId: v.id("tenants"),
        name: v.string(),
        type: clientType,
        redirectUris: v.array(v.string()),
        postLogoutRedirectUris: v.optional(v.array(v.string())),
        signupMode: v.optional(signupMode),
        defaultProfile: v.optional(v.string()),
        userPrefsMode: v.optional(userPrefsMode),
        session: v.optional(clientSessionConfig),
        mappers: v.optional(v.array(mapper)),
        branding: v.optional(branding),
      },
      scope: "admin:write",
      handler: async (ctx, args, user) => {
        const userId = user.userId as Id<"users">;
        await ctx.runQuery(internal.mcpOps.assertTenantAdmin, {
          userId,
          tenantId: args.tenantId,
        });
        let secret: string | null = null;
        let secretHash: string | undefined;
        if (args.type === "confidential") {
          secret = generateClientSecret();
          secretHash = await hashClientSecret(secret);
        }
        const id = await ctx.runMutation(internal.clients.create, {
          actor: userActor(userId),
          auditOrigin: "mcp",
          ...args,
          secretHash,
        });
        const doc = await ctx.runQuery(internal.clients.getById, { clientId: id });
        return { id, clientId: doc!.clientId, secret };
      },
    }),

    clients_update: tool({
      description:
        "Atualiza configurações de um client (nome, redirectUris, signupMode, defaultProfile, sessão, mappers, branding ou disabled).",
      args: {
        clientId: v.id("clients"),
        name: v.optional(v.string()),
        redirectUris: v.optional(v.array(v.string())),
        postLogoutRedirectUris: v.optional(v.array(v.string())),
        signupMode: v.optional(signupMode),
        defaultProfile: v.optional(v.union(v.string(), v.null())),
        userPrefsMode: v.optional(userPrefsMode),
        session: v.optional(clientSessionConfig),
        mappers: v.optional(v.array(mapper)),
        branding: v.optional(branding),
        disabled: v.optional(v.boolean()),
      },
      scope: "admin:write",
      handler: async (ctx, args, user) => ({
        clientId: await ctx.runMutation(internal.mcpOps.clientsUpdate, {
          userId: user.userId as Id<"users">,
          ...args,
        }),
      }),
    }),

    clients_rotate_secret: tool({
      description:
        "Rotaciona o secret de um client confidencial, invalidando o secret anterior e retornando o novo uma única vez. Exige confirm: true.",
      args: {
        clientId: v.id("clients"),
        confirm: v.boolean(),
      },
      annotations: { destructiveHint: true },
      scope: "admin:write",
      handler: async (ctx, args, user) => {
        requireConfirm(args.confirm, "rotacionar o secret do client");
        const userId = user.userId as Id<"users">;
        await ctx.runQuery(internal.mcpOps.assertClientAdmin, {
          userId,
          clientId: args.clientId,
        });
        const secret = generateClientSecret();
        const secretHash = await hashClientSecret(secret);
        await ctx.runMutation(internal.clients.rotateSecret, {
          actor: userActor(userId),
          auditOrigin: "mcp",
          clientId: args.clientId,
          secretHash,
        });
        return { secret };
      },
    }),

    // ---- Access Schema ------------------------------------------------------
    access_schema_get: tool({
      description:
        "Consulta o accessSchema atual (perfis, escopos, modificadores, dimensões e versão) de um client.",
      args: { clientId: v.id("clients") },
      annotations: { readOnlyHint: true },
      scope: "admin:read",
      handler: async (ctx, args, user) =>
        await ctx.runQuery(internal.mcpOps.accessSchemaGet, {
          userId: user.userId as Id<"users">,
          clientId: args.clientId,
        }),
    }),

    access_schema_set: tool({
      description:
        "Define ou atualiza o accessSchema de um client (perfis, escopos, modificadores e dimensões) e retorna a nova versão.",
      args: {
        clientId: v.id("clients"),
        profiles: v.array(
          v.object({
            key: v.string(),
            name: v.optional(v.string()),
            description: v.optional(v.string()),
            dimensions: v.array(v.string()),
          }),
        ),
        scopes: v.array(keyed),
        modifiers: v.array(keyed),
        dimensions: v.array(
          v.object({
            key: v.string(),
            name: v.optional(v.string()),
            entityType: v.string(),
            dependsOn: v.optional(v.string()),
          }),
        ),
      },
      scope: "admin:write",
      handler: async (ctx, args, user) => ({
        version: await ctx.runMutation(internal.mcpOps.accessSchemaSet, {
          userId: user.userId as Id<"users">,
          ...args,
        }),
      }),
    }),

    // ---- Entidades ----------------------------------------------------------
    entities_list_types: tool({
      description: "Lista os tipos de entidade configurados num tenant.",
      args: { tenantId: v.id("tenants") },
      annotations: { readOnlyHint: true },
      scope: "admin:read",
      handler: async (ctx, args, user) =>
        await ctx.runQuery(internal.mcpOps.entitiesListTypes, {
          userId: user.userId as Id<"users">,
          tenantId: args.tenantId,
        }),
    }),

    entities_create_type: tool({
      description: "Cria um novo tipo de entidade num tenant (ex.: loja, empresa).",
      args: {
        tenantId: v.id("tenants"),
        key: v.string(),
        name: v.string(),
      },
      scope: "admin:write",
      handler: async (ctx, args, user) => ({
        entityTypeId: await ctx.runMutation(internal.mcpOps.entitiesCreateType, {
          userId: user.userId as Id<"users">,
          ...args,
        }),
      }),
    }),

    entities_list_by_type: tool({
      description: "Lista as entidades de um determinado tipo num tenant.",
      args: {
        tenantId: v.id("tenants"),
        type: v.string(),
      },
      annotations: { readOnlyHint: true },
      scope: "admin:read",
      handler: async (ctx, args, user) =>
        await ctx.runQuery(internal.mcpOps.entitiesListByType, {
          userId: user.userId as Id<"users">,
          ...args,
        }),
    }),

    entities_create: tool({
      description:
        "Cria uma nova entidade num tenant para uso em dimensões de grants (com parentId e externalId opcionais).",
      args: {
        tenantId: v.id("tenants"),
        type: v.string(),
        name: v.string(),
        parentId: v.optional(v.id("entities")),
        externalId: v.optional(v.string()),
      },
      scope: "admin:write",
      handler: async (ctx, args, user) => ({
        entityId: await ctx.runMutation(internal.mcpOps.entitiesCreate, {
          userId: user.userId as Id<"users">,
          ...args,
        }),
      }),
    }),

    // ---- Grants -------------------------------------------------------------
    grants_list_users: tool({
      description:
        "Lista usuários que possuem grants num client (paginado por usuário, com e-mail principal e grants).",
      args: {
        clientId: v.id("clients"),
        numItems: v.optional(v.number()),
        cursor: v.optional(v.union(v.string(), v.null())),
      },
      annotations: { readOnlyHint: true },
      scope: "admin:read",
      handler: async (ctx, args, user) =>
        await ctx.runQuery(internal.mcpOps.grantsListUsersByClient, {
          userId: user.userId as Id<"users">,
          clientId: args.clientId,
          paginationOpts: paginationOpts(args.numItems, args.cursor),
        }),
    }),

    grants_grant: tool({
      description:
        "Concede um grant (perfil, escopos, modificadores e dimensões) a um usuário num client.",
      args: {
        clientId: v.id("clients"),
        userId: v.id("users"),
        ...grantInput,
      },
      scope: "admin:write",
      handler: async (ctx, args, user) => ({
        grantId: await ctx.runMutation(internal.mcpOps.grantsGrant, {
          actorUserId: user.userId as Id<"users">,
          ...args,
        }),
      }),
    }),

    grants_revoke: tool({
      description:
        "Revoga um grant pelo ID (se for o último grant do usuário no client, revoga os refresh tokens imediatamente). Exige confirm: true.",
      args: {
        grantId: v.id("grants"),
        confirm: v.boolean(),
      },
      annotations: { destructiveHint: true },
      scope: "admin:write",
      handler: async (ctx, args, user) => {
        requireConfirm(args.confirm, "revogar o grant");
        return {
          gv: await ctx.runMutation(internal.mcpOps.grantsRevoke, {
            userId: user.userId as Id<"users">,
            grantId: args.grantId,
          }),
        };
      },
    }),

    // ---- Convites -----------------------------------------------------------
    invites_list_pending: tool({
      description:
        "Lista os convites pendentes e dentro do prazo de um client (paginado, sem tokenHash).",
      args: {
        clientId: v.id("clients"),
        numItems: v.optional(v.number()),
        cursor: v.optional(v.union(v.string(), v.null())),
      },
      annotations: { readOnlyHint: true },
      scope: "admin:read",
      handler: async (ctx, args, user) =>
        await ctx.runQuery(internal.mcpOps.invitesListPendingByClient, {
          userId: user.userId as Id<"users">,
          clientId: args.clientId,
          paginationOpts: paginationOpts(args.numItems, args.cursor),
        }),
    }),

    invites_send: tool({
      description:
        "Cria e envia um convite por e-mail para um client com grant pré-configurado; retorna inviteId, token e emailSent.",
      args: {
        clientId: v.id("clients"),
        email: v.string(),
        ...grantInput,
        expiresInSec: v.optional(v.number()),
      },
      scope: "admin:write",
      handler: async (ctx, args, user) => {
        const userId = user.userId as Id<"users">;
        await ctx.runQuery(internal.mcpOps.assertClientAdmin, {
          userId,
          clientId: args.clientId,
        });
        return await ctx.runAction(internal.invites.send, {
          actor: userActor(userId),
          auditOrigin: "mcp",
          ...args,
          invitedBy: userId,
        });
      },
    }),

    invites_revoke: tool({
      description: "Revoga um convite pendente pelo ID. Exige confirm: true.",
      args: {
        inviteId: v.id("invites"),
        confirm: v.boolean(),
      },
      annotations: { destructiveHint: true },
      scope: "admin:write",
      handler: async (ctx, args, user) => {
        requireConfirm(args.confirm, "revogar o convite");
        await ctx.runMutation(internal.mcpOps.invitesRevoke, {
          userId: user.userId as Id<"users">,
          inviteId: args.inviteId,
        });
        return { revoked: true };
      },
    }),

    // ---- Acessos pendentes --------------------------------------------------
    access_list_pending: tool({
      description: "Lista solicitações de acesso pendentes de aprovação num client (paginado).",
      args: {
        clientId: v.id("clients"),
        numItems: v.optional(v.number()),
        cursor: v.optional(v.union(v.string(), v.null())),
      },
      annotations: { readOnlyHint: true },
      scope: "admin:read",
      handler: async (ctx, args, user) =>
        await ctx.runQuery(internal.mcpOps.accessListPendingByClient, {
          userId: user.userId as Id<"users">,
          clientId: args.clientId,
          paginationOpts: paginationOpts(args.numItems, args.cursor),
        }),
    }),

    access_approve: tool({
      description:
        "Aprova uma solicitação de acesso pendente (ou recusada antes) concedendo o grant informado.",
      args: {
        accessId: v.id("clientAccess"),
        ...grantInput,
      },
      scope: "admin:write",
      handler: async (ctx, args, user) => ({
        grantId: await ctx.runMutation(internal.mcpOps.accessApprove, {
          userId: user.userId as Id<"users">,
          ...args,
        }),
      }),
    }),

    access_reject: tool({
      description: "Recusa uma solicitação de acesso pendente. Exige confirm: true.",
      args: {
        accessId: v.id("clientAccess"),
        reason: v.optional(v.string()),
        confirm: v.boolean(),
      },
      annotations: { destructiveHint: true },
      scope: "admin:write",
      handler: async (ctx, args, user) => {
        requireConfirm(args.confirm, "recusar a solicitação de acesso");
        await ctx.runMutation(internal.mcpOps.accessReject, {
          userId: user.userId as Id<"users">,
          accessId: args.accessId,
          reason: args.reason,
        });
        return { rejected: true };
      },
    }),

    // ---- Audit log e retenção -----------------------------------------------
    audit_search: tool({
      description:
        "Busca entradas no audit log de um tenant (mais recentes primeiro, paginado) com filtros opcionais de ação, ator, client e intervalo de datas (ms).",
      args: {
        tenantId: v.id("tenants"),
        numItems: v.optional(v.number()),
        cursor: v.optional(v.union(v.string(), v.null())),
        action: v.optional(v.string()),
        actor: v.optional(actorValidator),
        clientId: v.optional(v.id("clients")),
        from: v.optional(v.number()),
        to: v.optional(v.number()),
      },
      annotations: { readOnlyHint: true },
      scope: "admin:read",
      handler: async (ctx, args, user) => {
        const { numItems, cursor, ...filters } = args;
        return await ctx.runQuery(internal.mcpOps.auditSearch, {
          userId: user.userId as Id<"users">,
          paginationOpts: paginationOpts(numItems, cursor),
          ...filters,
        });
      },
    }),

    audit_get_retention_days: tool({
      description:
        "Consulta o prazo global de retenção do audit log em dias (restrito a super admin).",
      args: {},
      annotations: { readOnlyHint: true },
      scope: "admin:read",
      handler: async (ctx, _args, user) => ({
        days: await ctx.runQuery(internal.mcpOps.auditGetRetentionDays, {
          userId: user.userId as Id<"users">,
        }),
      }),
    }),

    audit_set_retention_days: tool({
      description:
        "Altera o prazo global de retenção do audit log em dias (inteiro >= 1; restrito a super admin).",
      args: { days: v.number() },
      scope: "admin:write",
      handler: async (ctx, args, user) => {
        await ctx.runMutation(internal.mcpOps.auditSetRetentionDays, {
          userId: user.userId as Id<"users">,
          days: args.days,
        });
        return { days: args.days };
      },
    }),

    // ---- Chaves de assinatura -----------------------------------------------
    keys_list: tool({
      description:
        "Lista apenas os metadados das chaves de assinatura JWT/JWKS (kid, algoritmo, status e datas; nunca expõe chave privada; restrito a super admin).",
      args: {},
      annotations: { readOnlyHint: true },
      scope: "admin:read",
      handler: async (ctx, _args, user) =>
        await ctx.runQuery(internal.mcpOps.keysList, {
          userId: user.userId as Id<"users">,
        }),
    }),
  },
});

export const {
  getAuthRequest,
  authorize,
  listConnections,
  revokeConnection,
  createApiKey,
} = mcp.api({
  getUserId: async (ctx) => {
    const runQuery = (ctx as { runQuery?: ActionCtx["runQuery"] }).runQuery;
    if (!runQuery) return null;
    return await runQuery(internal.authSession.getVerifiedUserId, {});
  },
});
