import { McpServer, tool } from "@convex-dev/mcp";
import type { ActionCtx } from "./_generated/server";
import { ConvexError, v } from "convex/values";
import { accessSchemaFields } from "./schema/access";
import { components, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { SITE_URL } from "./auth";
import { userActor } from "./admin/auth";
import { generateClientSecret, hashClientSecret } from "./lib/clientSecret";
import { grantInput } from "./lib/grantInput";
import { bulkAddLine, bulkRevokeItem } from "./bulkAccess";
import { themePreference } from "./schema/userPrefs";
import { sendAdminPasswordReset } from "./lib/passwordReset";
import { notificationAudience } from "./schema/notifications";
import {
  actor as actorValidator,
  branding,
  clientSessionConfig,
  clientType,
  loginPageConfig,
  mapper,
  mfaPolicy,
  sessionConfigPatch,
  signupMode,
  userPrefsMode,
} from "./lib/validators";
import { loginPageColorWarnings } from "../packages/ui/src/lib/contrast";

/** Avisos de contraste das cores salvas do login: os mesmos que o painel mostra. */
function colorWarnings(client: Pick<Doc<"clients">, "loginPage" | "branding"> | null) {
  const warnings = client?.loginPage
    ? loginPageColorWarnings(client.loginPage, client.branding?.primaryColor)
    : [];
  return warnings.length > 0 ? { loginPageWarnings: warnings } : {};
}

function requireConfirm(confirm: boolean, actionLabel: string): void {
  if (confirm !== true) {
    throw new ConvexError(`Confirmação obrigatória: informe confirm: true para ${actionLabel}.`);
  }
}

const DAY_MS = 24 * 60 * 60 * 1000;

const announcementToolFields = {
  title: v.string(),
  description: v.string(),
  link: v.optional(v.string()),
  audience: notificationAudience,
  expiresAt: v.optional(v.number()),
  expiresInDays: v.optional(v.number()),
};

function resolveExpiresAt(expiresAt?: number, expiresInDays?: number): number {
  if (expiresAt !== undefined) return expiresAt;
  return Date.now() + (expiresInDays ?? 30) * DAY_MS;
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
    "Servidor MCP administrativo do GateKey. Todas as operações respeitam a autorização do usuário autenticado (super admin ou admin do tenant — promovível via users_set_tenant_role). Operações destrutivas ou de revogação exigem confirm: true. Perfis no accessSchema podem habilitar managesUsers: true para delegar gestão de usuários no painel (/admin/users) e via API HTTP autenticada pelo usuário (/t/<slug>/api/user-management/* / createUserManagementClient do @gatekey/sdk-react): sem dimensões (ex.: Root) gerencia todo o app; com dimensões (ex.: empresa) fica travado às entidades do gestor (e filhas via dependsOn) e a um subconjunto das suas permissions, sem auto-edição.",
  consentUrl: `${SITE_URL}/connect`,
  scopes: {
    "admin:read":
      "Consultar tenants, clients, accessSchema, entidades, grants, convites, acessos pendentes, novidades, notificações, audit log e chaves de assinatura",
    "admin:write":
      "Criar e alterar tenants, clients, accessSchema, entidades, grants, convites, acessos pendentes, novidades, notificações e retenção do audit log",
    account:
      "Ver os apps em que você tem acesso, ver ou alterar seu perfil (nome, tema e cor) e ver ou encerrar suas sessões",
  },
  tools: {
    // ---- Minha conta (qualquer usuário) -------------------------------------
    me_list_apps: tool({
      description:
        "Lista os apps em que você tem acesso, com o endereço para abrir cada um, seus perfis e se o acesso está suspenso.",
      args: {},
      annotations: { readOnlyHint: true },
      scope: "account",
      handler: async (ctx, _args, user) =>
        await ctx.runQuery(internal.mcpOps.meApps, { userId: user.userId as Id<"users"> }),
    }),

    me_get_profile: tool({
      description: "Mostra seu perfil no GateKey: nome, e-mail, foto, tema e cor de destaque.",
      args: {},
      annotations: { readOnlyHint: true },
      scope: "account",
      handler: async (ctx, _args, user) =>
        await ctx.runQuery(internal.mcpOps.meProfile, { userId: user.userId as Id<"users"> }),
    }),

    me_update_profile: tool({
      description:
        "Altera seu perfil: nome, tema (light, dark ou system) e cor de destaque (#rrggbb). null volta ao padrão. Foto, senha, passkey e MFA só pela tela Minha conta.",
      args: {
        name: v.optional(v.union(v.string(), v.null())),
        theme: v.optional(v.union(themePreference, v.null())),
        accentColor: v.optional(v.union(v.string(), v.null())),
      },
      scope: "account",
      handler: async (ctx, args, user) => {
        await ctx.runMutation(internal.mcpOps.meUpdateProfile, {
          userId: user.userId as Id<"users">,
          ...args,
        });
        return { updated: true };
      },
    }),

    me_list_sessions: tool({
      description:
        "Lista onde sua conta está conectada: aparelho, como entrou, quando e, na sessão temporária, até quando vale (temporaryUntil). Liberar login e estender sessão só pelo celular, com a digital.",
      args: {},
      annotations: { readOnlyHint: true },
      scope: "account",
      handler: async (ctx, _args, user) =>
        await ctx.runQuery(internal.mcpOps.meSessions, { userId: user.userId as Id<"users"> }),
    }),

    me_revoke_session: tool({
      description:
        "Encerra uma das suas sessões, no GateKey e nos apps abertos por ela. Exige confirm: true.",
      args: { sessionId: v.string(), confirm: v.boolean() },
      scope: "account",
      handler: async (ctx, { sessionId, confirm }, user) => {
        requireConfirm(confirm, "encerrar esta sessão");
        return {
          revoked: await ctx.runMutation(internal.mcpOps.meRevokeSession, {
            userId: user.userId as Id<"users">,
            sessionId,
          }),
        };
      },
    }),

    // ---- Super admins (só super admin) --------------------------------------
    super_admins_list: tool({
      description: "Lista os super admins do GateKey (quem administra todos os tenants).",
      args: {},
      annotations: { readOnlyHint: true },
      scope: "admin:read",
      handler: async (ctx, _args, user) =>
        await ctx.runQuery(internal.mcpOps.superAdminsList, { userId: user.userId as Id<"users"> }),
    }),

    super_admins_add: tool({
      description:
        "Torna super admin do GateKey a pessoa com este e-mail. Ela precisa já ter conta no GateKey. Exige confirm: true.",
      args: { email: v.string(), confirm: v.boolean() },
      scope: "admin:write",
      handler: async (ctx, { email, confirm }, user) => {
        requireConfirm(confirm, "tornar alguém super admin do GateKey");
        const userId = await ctx.runMutation(internal.mcpOps.superAdminsAdd, {
          userId: user.userId as Id<"users">,
          email,
        });
        return { userId };
      },
    }),

    super_admins_remove: tool({
      description:
        "Tira o papel de super admin de uma pessoa. O GateKey nunca fica sem super admin. Exige confirm: true.",
      args: { userId: v.id("users"), confirm: v.boolean() },
      scope: "admin:write",
      handler: async (ctx, { userId, confirm }, user) => {
        requireConfirm(confirm, "tirar um super admin");
        await ctx.runMutation(internal.mcpOps.superAdminsRemove, {
          userId: user.userId as Id<"users">,
          targetUserId: userId,
        });
        return { removed: true };
      },
    }),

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
      description: "Lista os tenants que o usuário administra (super admin vê todos os tenants).",
      args: {},
      annotations: { readOnlyHint: true },
      scope: "admin:read",
      handler: async (ctx, _args, user) =>
        await ctx.runQuery(internal.mcpOps.tenantsList, {
          userId: user.userId as Id<"users">,
        }),
    }),

    tenants_create: tool({
      description: "Cria um novo tenant no GateKey (restrito a super admin). Grava no audit log.",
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
      description: "Lista os clients de um tenant sem expor secretHash (informa apenas hasSecret).",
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
        "Cria um client OIDC/OAuth num tenant com o ID público escolhido (publicId, ex.: myshort). Se for confidential, gera e retorna o secret em claro uma única vez.",
      args: {
        tenantId: v.id("tenants"),
        name: v.string(),
        /** ID público legível (ex.: myshort): vai na URL de login e no `aud`. Único no GateKey. */
        publicId: v.string(),
        type: clientType,
        redirectUris: v.array(v.string()),
        postLogoutRedirectUris: v.optional(v.array(v.string())),
        /** Origens liberadas no CORS: "+" usa as das redirectUris, ou origens exatas. */
        webOrigins: v.optional(v.array(v.string())),
        /** Endpoint do app que recebe o back-channel logout (https; http só em localhost). */
        backchannelLogoutUri: v.optional(v.string()),
        /** Avisa o app também quando os grants mudam e a pessoa segue com acesso (SDK novo). */
        backchannelOnGrantChange: v.optional(v.boolean()),
        allowGoogleLogin: v.optional(v.boolean()),
        /** Exige MFA na entrada do app; só vale com o tenant em MFA opcional (passkey e Google passam). */
        requireMfa: v.optional(v.boolean()),
        signupMode: v.optional(signupMode),
        defaultProfile: v.optional(v.string()),
        userPrefsMode: v.optional(userPrefsMode),
        session: v.optional(clientSessionConfig),
        mappers: v.optional(v.array(mapper)),
        branding: v.optional(branding),
        /** Personalização completa da página de login (estruturada e/ou CSS/HTML livre). */
        loginPage: v.optional(loginPageConfig),
        /** Escopos da Management API que o app pode pedir (só client confidential). */
        managementScopes: v.optional(v.array(v.string())),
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
        return { id, clientId: doc!.clientId, secret, ...colorWarnings(doc) };
      },
    }),

    clients_update: tool({
      description:
        "Atualiza configurações de um client (nome, ID público, redirectUris, signupMode, defaultProfile, sessão, mappers, branding, loginPage (troca o objeto inteiro; cores dos botões em accentColor, buttonFg, secondaryButtonFg e secondaryButtonBorder, automáticas quando ausentes; loginPageWarnings na resposta avisa das que ficam ruins de ler), backchannelLogoutUri, backchannelOnGrantChange, allowGoogleLogin (aceitar login com Google; recusado se o tenant exige MFA), requireMfa (exigir MFA na entrada do app; só vale com o tenant em MFA opcional; passkey e Google passam), managementScopes ou disabled).",
      args: {
        clientId: v.id("clients"),
        name: v.optional(v.string()),
        /** Troca o ID público (ex.: myshort). Apps que usam o ID antigo param de logar. */
        publicId: v.optional(v.string()),
        redirectUris: v.optional(v.array(v.string())),
        postLogoutRedirectUris: v.optional(v.array(v.string())),
        /** Origens liberadas no CORS: "+" usa as das redirectUris, ou origens exatas. */
        webOrigins: v.optional(v.array(v.string())),
        /** Endpoint do app que recebe o back-channel logout; null remove. */
        backchannelLogoutUri: v.optional(v.union(v.string(), v.null())),
        /** Avisa o app também quando os grants mudam e a pessoa segue com acesso (SDK novo). */
        backchannelOnGrantChange: v.optional(v.boolean()),
        allowGoogleLogin: v.optional(v.boolean()),
        /** Exige MFA na entrada do app; só vale com o tenant em MFA opcional (passkey e Google passam). */
        requireMfa: v.optional(v.boolean()),
        signupMode: v.optional(signupMode),
        defaultProfile: v.optional(v.union(v.string(), v.null())),
        userPrefsMode: v.optional(userPrefsMode),
        session: v.optional(clientSessionConfig),
        mappers: v.optional(v.array(mapper)),
        branding: v.optional(branding),
        /** Personalização completa da página de login; null remove. */
        loginPage: v.optional(v.union(loginPageConfig, v.null())),
        disabled: v.optional(v.boolean()),
        /** Troca os escopos da Management API que o app pode pedir. */
        managementScopes: v.optional(v.array(v.string())),
      },
      scope: "admin:write",
      handler: async (ctx, args, user) => {
        const clientId = await ctx.runMutation(internal.mcpOps.clientsUpdate, {
          userId: user.userId as Id<"users">,
          ...args,
        });
        if (!args.loginPage && !args.branding) return { clientId };
        const doc = await ctx.runQuery(internal.clients.getById, { clientId: args.clientId });
        return { clientId, ...colorWarnings(doc) };
      },
    }),

    clients_rotate_server_secret: tool({
      description:
        "Gera ou troca a credencial de servidor de um app público (SPA): um segredo que só o backend do app usa para pedir token client_credentials e chamar a Management API (padrão: ler grants). Invalida o anterior e retorna o novo uma única vez. Exige confirm: true.",
      args: {
        clientId: v.id("clients"),
        managementScopes: v.optional(v.array(v.string())),
        confirm: v.boolean(),
      },
      annotations: { destructiveHint: true },
      scope: "admin:write",
      handler: async (ctx, args, user) => {
        requireConfirm(args.confirm, "gerar a credencial de servidor do app");
        const userId = user.userId as Id<"users">;
        await ctx.runQuery(internal.mcpOps.assertClientAdmin, { userId, clientId: args.clientId });
        const secret = generateClientSecret();
        await ctx.runMutation(internal.clients.setServerSecret, {
          actor: userActor(userId),
          auditOrigin: "mcp",
          clientId: args.clientId,
          serverSecretHash: await hashClientSecret(secret),
        });
        await ctx.runMutation(internal.clients.update, {
          actor: userActor(userId),
          clientId: args.clientId,
          managementScopes: args.managementScopes ?? ["grants:read"],
        });
        return { secret };
      },
    }),

    clients_remove_server_secret: tool({
      description:
        "Remove a credencial de servidor de um app público: o backend dele perde o acesso à Management API. Exige confirm: true.",
      args: { clientId: v.id("clients"), confirm: v.boolean() },
      annotations: { destructiveHint: true },
      scope: "admin:write",
      handler: async (ctx, args, user) => {
        requireConfirm(args.confirm, "remover a credencial de servidor do app");
        const userId = user.userId as Id<"users">;
        await ctx.runQuery(internal.mcpOps.assertClientAdmin, { userId, clientId: args.clientId });
        await ctx.runMutation(internal.clients.update, {
          actor: userActor(userId),
          clientId: args.clientId,
          managementScopes: [],
        });
        await ctx.runMutation(internal.clients.setServerSecret, {
          actor: userActor(userId),
          auditOrigin: "mcp",
          clientId: args.clientId,
          serverSecretHash: null,
        });
        return { removed: true };
      },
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
        "Consulta o accessSchema atual (perfis, permissões, dimensões e versão) de um client.",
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
        'Define ou atualiza o accessSchema de um client (perfis, permissões e dimensões) e retorna a nova versão. Cada permissão tem key, description opcional e requires opcional (outra permissão exigida); cada perfil pode limitar permissions (vazio = aceita todas) e definir defaultPermissions. Perfis com managesUsers: true habilitam gestão delegada de usuários no app (painel /admin/users e API /t/<slug>/api/user-management/*): perfis sem dimensões gerenciam o app todo; perfis com dimensões ficam restritos às entidades do gestor (e filhas via dependsOn) e às suas permissions. Perfil com invite { sender, purpose } manda o convite em nome do app ("<sender> te convidou para <purpose>"), sem citar o tenant nem quem convidou; use em perfis de cliente final. O texto pode citar o nome da entidade do acesso convidado com {dimension.<chave>.name} (ex.: sender "{dimension.unidade.name}"), só com dimensões do próprio perfil. Numa dimensão, entityTypes (inclui entityType) aceita mais de um tipo (ex.: área ou departamento; o token traz o tipo escolhido) e within trava a escolha dentro de uma ou várias entidades (ex.: só departamentos da empresa InBot). O schema é recusado se deixar de fora um acesso que já existe.',
      args: {
        clientId: v.id("clients"),
        ...accessSchemaFields,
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

    entities_list_all: tool({
      description: "Lista todas as entidades de um tenant (todos os tipos e vínculos parentId).",
      args: {
        tenantId: v.id("tenants"),
      },
      annotations: { readOnlyHint: true },
      scope: "admin:read",
      handler: async (ctx, args, user) =>
        await ctx.runQuery(internal.mcpOps.entitiesListAll, {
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

    entities_update: tool({
      description:
        "Atualiza nome, parentId ou externalId de uma entidade (informe null em parentId/externalId para limpar).",
      args: {
        tenantId: v.id("tenants"),
        entityId: v.id("entities"),
        name: v.optional(v.string()),
        parentId: v.optional(v.union(v.id("entities"), v.null())),
        externalId: v.optional(v.union(v.string(), v.null())),
      },
      scope: "admin:write",
      handler: async (ctx, args, user) => ({
        entityId: await ctx.runMutation(internal.mcpOps.entitiesUpdate, {
          userId: user.userId as Id<"users">,
          ...args,
        }),
      }),
    }),

    entities_remove: tool({
      description:
        "Remove uma entidade sem filhos nem grants/convites pendentes vinculados. Exige confirm: true.",
      args: {
        tenantId: v.id("tenants"),
        entityId: v.id("entities"),
        confirm: v.boolean(),
      },
      scope: "admin:write",
      handler: async (ctx, { confirm, ...args }, user) => {
        requireConfirm(confirm, "remover a entidade");
        return {
          entityId: await ctx.runMutation(internal.mcpOps.entitiesRemove, {
            userId: user.userId as Id<"users">,
            ...args,
          }),
        };
      },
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

    users_list: tool({
      description:
        "Lista os usuários do tenant (membros e quem tem acesso ou pedido em algum app), com e-mail, quantos apps acessa e pedidos pendentes.",
      args: { tenantId: v.id("tenants") },
      annotations: { readOnlyHint: true },
      scope: "admin:read",
      handler: async (ctx, args, user) =>
        await ctx.runQuery(internal.mcpOps.usersList, {
          userId: user.userId as Id<"users">,
          tenantId: args.tenantId,
        }),
    }),

    users_get_access: tool({
      description:
        "Mostra, para um usuário, todos os apps do tenant com o accessSchema de cada um, os grants atuais e o pedido de acesso (o mesmo painel lateral da tela de usuários).",
      args: { tenantId: v.id("tenants"), userId: v.id("users") },
      annotations: { readOnlyHint: true },
      scope: "admin:read",
      handler: async (ctx, args, user) =>
        await ctx.runQuery(internal.mcpOps.usersGetAccess, {
          userId: user.userId as Id<"users">,
          tenantId: args.tenantId,
          targetUserId: args.userId,
        }),
    }),

    users_set_app_access: tool({
      description:
        "Define de uma vez todos os grants do usuário num app (substitui os atuais; o que não muda fica). Lista vazia tira o acesso e encerra as sessões do app: exige confirm: true nesse caso.",
      args: {
        clientId: v.id("clients"),
        userId: v.id("users"),
        grants: v.array(v.object(grantInput)),
        confirm: v.optional(v.boolean()),
      },
      scope: "admin:write",
      handler: async (ctx, { confirm, ...args }, user) => {
        if (args.grants.length === 0) requireConfirm(confirm ?? false, "tirar o acesso ao app");
        return {
          gv: await ctx.runMutation(internal.mcpOps.usersSetAppAccess, {
            actorUserId: user.userId as Id<"users">,
            ...args,
          }),
        };
      },
    }),

    access_bulk_list: tool({
      description:
        "Lista quem tem acesso a um app: uma linha por grant (usuários e convidados), com perfil, entidades, permissões e se está suspenso. Use o grantId (ou inviteId + grantKey) para revogar em lote.",
      args: { clientId: v.id("clients") },
      annotations: { readOnlyHint: true },
      scope: "admin:read",
      handler: async (ctx, args, user) =>
        await ctx.runQuery(internal.mcpOps.accessBulkList, {
          actorUserId: user.userId as Id<"users">,
          ...args,
        }),
    }),

    access_bulk_preview_add: tool({
      description:
        "Prévia de um lote de acesso (até 200 pessoas): para cada linha (target userId ou inviteId, grant, mode add|replace) diz ok, duplicate, exclusive_conflict, suspended ou invalid (com o código). Não grava. Mostre a prévia ao usuário antes de access_bulk_add.",
      args: { clientId: v.id("clients"), lines: v.array(bulkAddLine) },
      annotations: { readOnlyHint: true },
      scope: "admin:read",
      handler: async (ctx, args, user) =>
        await ctx.runQuery(internal.mcpOps.accessBulkPreviewAdd, {
          actorUserId: user.userId as Id<"users">,
          ...args,
        }),
    }),

    access_bulk_add: tool({
      description:
        "Aplica um lote de acesso: soma o grant de cada linha aos que a pessoa já tem (mode replace fica só com ele); convidado recebe o acesso guardado no convite. Tudo ou nada: uma linha com erro (BULK_LINE, com o índice) desfaz o lote. Rode access_bulk_preview_add antes. Exige confirm: true.",
      args: { clientId: v.id("clients"), lines: v.array(bulkAddLine), confirm: v.boolean() },
      scope: "admin:write",
      handler: async (ctx, { confirm, ...args }, user) => {
        requireConfirm(confirm, "aplicar o lote de acesso");
        return await ctx.runMutation(internal.mcpOps.accessBulkAdd, {
          actorUserId: user.userId as Id<"users">,
          ...args,
        });
      },
    }),

    access_bulk_preview_revoke: tool({
      description:
        "Prévia de uma revogação em lote: por pessoa, quantos grants saem, quantos ficam e se perde todo o acesso (a sessão no app cai); erros por item (ex.: LAST_HOLDER). Não grava.",
      args: { clientId: v.id("clients"), items: v.array(bulkRevokeItem) },
      annotations: { readOnlyHint: true },
      scope: "admin:read",
      handler: async (ctx, args, user) =>
        await ctx.runQuery(internal.mcpOps.accessBulkPreviewRevoke, {
          actorUserId: user.userId as Id<"users">,
          ...args,
        }),
    }),

    access_bulk_revoke: tool({
      description:
        "Revoga vários grants de um app de uma vez (grantId, ou inviteId + grantKey para convidado). Quem fica sem nenhum grant perde o acesso e as sessões do app. Tudo ou nada. Rode access_bulk_preview_revoke antes. Exige confirm: true.",
      args: { clientId: v.id("clients"), items: v.array(bulkRevokeItem), confirm: v.boolean() },
      annotations: { destructiveHint: true },
      scope: "admin:write",
      handler: async (ctx, { confirm, ...args }, user) => {
        requireConfirm(confirm, "revogar os acessos em lote");
        return await ctx.runMutation(internal.mcpOps.accessBulkRevoke, {
          actorUserId: user.userId as Id<"users">,
          ...args,
        });
      },
    }),

    users_suspend: tool({
      description:
        "Suspende a pessoa num app: o acesso configurado fica, mas login e refresh são recusados e as sessões caem. Exige confirm: true.",
      args: {
        clientId: v.id("clients"),
        userId: v.id("users"),
        reason: v.optional(v.string()),
        confirm: v.boolean(),
      },
      annotations: { destructiveHint: true },
      scope: "admin:write",
      handler: async (ctx, { confirm, ...args }, user) => {
        requireConfirm(confirm, "suspender a pessoa no app");
        await ctx.runMutation(internal.mcpOps.usersSuspend, {
          actorUserId: user.userId as Id<"users">,
          ...args,
        });
        return { suspended: true };
      },
    }),

    users_reactivate: tool({
      description: "Reativa a pessoa suspensa num app; o acesso que ela tinha volta a valer.",
      args: { clientId: v.id("clients"), userId: v.id("users") },
      scope: "admin:write",
      handler: async (ctx, args, user) => {
        await ctx.runMutation(internal.mcpOps.usersReactivate, {
          actorUserId: user.userId as Id<"users">,
          ...args,
        });
        return { suspended: false };
      },
    }),

    users_invite: tool({
      description:
        "Convida uma pessoa para o tenant pelo e-mail (manda o e-mail com o link). Depois configure os acessos dela em cada app com users_set_invite_access: tudo vale quando ela aceitar.",
      args: { tenantId: v.id("tenants"), email: v.string(), name: v.optional(v.string()) },
      scope: "admin:write",
      handler: async (ctx, args, user) => {
        const userId = user.userId as Id<"users">;
        await ctx.runQuery(internal.mcpOps.assertTenantAdmin, { userId, tenantId: args.tenantId });
        const { inviteId, link, emailSent } = await ctx.runAction(internal.tenantInvites.send, {
          actor: userActor(userId),
          auditOrigin: "mcp",
          invitedBy: userId,
          ...args,
        });
        return { inviteId, link, emailSent };
      },
    }),

    users_list_invites: tool({
      description:
        "Lista os convites pendentes do tenant e quantos apps cada convidado já tem configurados.",
      args: { tenantId: v.id("tenants") },
      annotations: { readOnlyHint: true },
      scope: "admin:read",
      handler: async (ctx, args, user) =>
        await ctx.runQuery(internal.mcpOps.usersListInvites, {
          userId: user.userId as Id<"users">,
          tenantId: args.tenantId,
        }),
    }),

    users_get_invite_access: tool({
      description: "Mostra os acessos configurados para um convidado em cada app do tenant.",
      args: { inviteId: v.id("tenantInvites") },
      annotations: { readOnlyHint: true },
      scope: "admin:read",
      handler: async (ctx, args, user) =>
        await ctx.runQuery(internal.mcpOps.usersInviteOverview, {
          userId: user.userId as Id<"users">,
          inviteId: args.inviteId,
        }),
    }),

    users_set_invite_access: tool({
      description:
        "Define os grants que o convidado recebe num app quando aceitar o convite (substitui os configurados; lista vazia = nenhum acesso nesse app).",
      args: {
        inviteId: v.id("tenantInvites"),
        clientId: v.id("clients"),
        grants: v.array(v.object(grantInput)),
      },
      scope: "admin:write",
      handler: async (ctx, args, user) => {
        await ctx.runMutation(internal.mcpOps.usersSetInviteAccess, {
          actorUserId: user.userId as Id<"users">,
          ...args,
        });
        return { ok: true };
      },
    }),

    users_revoke_invite: tool({
      description: "Cancela um convite pendente (o link deixa de valer). Exige confirm: true.",
      args: { inviteId: v.id("tenantInvites"), confirm: v.boolean() },
      annotations: { destructiveHint: true },
      scope: "admin:write",
      handler: async (ctx, { confirm, inviteId }, user) => {
        requireConfirm(confirm, "cancelar o convite");
        await ctx.runMutation(internal.mcpOps.usersRevokeInvite, {
          actorUserId: user.userId as Id<"users">,
          inviteId,
        });
        return { revoked: true };
      },
    }),

    users_send_password_reset: tool({
      description:
        "Manda para a pessoa o e-mail de redefinir senha. Ninguém além dela vê ou define a senha.",
      args: { tenantId: v.id("tenants"), userId: v.id("users") },
      scope: "admin:write",
      handler: async (ctx, args, user) => {
        const email = await ctx.runQuery(internal.mcpOps.usersEmailForReset, {
          actorUserId: user.userId as Id<"users">,
          ...args,
        });
        if (!email) return { sent: false };
        return { sent: await sendAdminPasswordReset(ctx, email) };
      },
    }),

    users_unlock_mfa: tool({
      description:
        "Tira o bloqueio da verificação em duas etapas (MFA) da pessoa, posto depois de muitos códigos errados. Não apaga o app autenticador dela. Devolve unlocked: false se não havia bloqueio.",
      args: { tenantId: v.id("tenants"), userId: v.id("users") },
      scope: "admin:write",
      handler: async (ctx, args, user) =>
        await ctx.runMutation(internal.mcpOps.usersUnlockMfa, {
          actorUserId: user.userId as Id<"users">,
          ...args,
        }),
    }),

    users_set_tenant_role: tool({
      description: "Promove ou rebaixa um usuário como Admin do tenant (admin ou member).",
      args: {
        tenantId: v.id("tenants"),
        userId: v.id("users"),
        role: v.union(v.literal("admin"), v.literal("member")),
      },
      scope: "admin:write",
      handler: async (ctx, args, user) => {
        await ctx.runMutation(internal.mcpOps.usersSetTenantRole, {
          actorUserId: user.userId as Id<"users">,
          ...args,
        });
        return { ok: true };
      },
    }),

    grants_grant: tool({
      description: "Concede um grant (perfil, permissões e dimensões) a um usuário num client.",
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
        "Busca entradas no audit log de um tenant (mais recentes primeiro, paginado) com filtros opcionais de ação, ator, client e intervalo de datas (ms). Cada entrada traz `labels` legíveis (ator, alvo, pessoa citada, app, tenant, perfil) além dos ids.",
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

    // ---- Novidades e notificações (T15) ------------------------------------
    announcements_list: tool({
      description:
        "Lista as novidades (WhatsNew) de um client, inclusive as vencidas, mais novas primeiro, com as URLs das imagens.",
      args: { clientId: v.id("clients") },
      annotations: { readOnlyHint: true },
      scope: "admin:read",
      handler: async (ctx, args, user) =>
        await ctx.runQuery(internal.mcpOps.announcementsList, {
          userId: user.userId as Id<"users">,
          clientId: args.clientId,
        }),
    }),

    announcements_create: tool({
      description:
        'Publica uma novidade (WhatsNew) num client. Público: {"kind":"all"} (todos com grant), {"kind":"users","userIds":[...]} ou {"kind":"grants","profiles":[...],"permissions":[...]}. Prazo por expiresAt (epoch ms) ou expiresInDays (padrão 30). Sem imagens pelo MCP (use o painel). Grava no audit log.',
      args: { clientId: v.id("clients"), ...announcementToolFields },
      scope: "admin:write",
      handler: async (ctx, args, user) => {
        const { expiresAt, expiresInDays, ...rest } = args;
        return await ctx.runMutation(internal.mcpOps.announcementsCreate, {
          userId: user.userId as Id<"users">,
          ...rest,
          imageStorageIds: [],
          expiresAt: resolveExpiresAt(expiresAt, expiresInDays),
        });
      },
    }),

    announcements_update: tool({
      description:
        "Substitui título, descrição, link, público e prazo de uma novidade (as imagens enviadas pelo painel são mantidas). Grava no audit log.",
      args: { announcementId: v.id("announcements"), ...announcementToolFields },
      scope: "admin:write",
      handler: async (ctx, args, user) => {
        const { expiresAt, expiresInDays, ...rest } = args;
        const userId = user.userId as Id<"users">;
        const current = (await ctx.runQuery(internal.mcpOps.announcementImages, {
          userId,
          announcementId: args.announcementId,
        })) as Id<"_storage">[];
        return await ctx.runMutation(internal.mcpOps.announcementsUpdate, {
          userId,
          ...rest,
          imageStorageIds: current,
          expiresAt: resolveExpiresAt(expiresAt, expiresInDays),
        });
      },
    }),

    announcements_remove: tool({
      description:
        "Apaga uma novidade, as imagens e o registro de quem já viu. Exige confirm: true.",
      args: { announcementId: v.id("announcements"), confirm: v.boolean() },
      annotations: { destructiveHint: true },
      scope: "admin:write",
      handler: async (ctx, args, user) => {
        requireConfirm(args.confirm, "apagar a novidade");
        await ctx.runMutation(internal.mcpOps.announcementsRemove, {
          userId: user.userId as Id<"users">,
          announcementId: args.announcementId,
        });
        return { deleted: true };
      },
    }),

    notifications_list: tool({
      description:
        "Lista as notificações enviadas por um client (painel, MCP ou Management API), mais novas primeiro.",
      args: { clientId: v.id("clients"), limit: v.optional(v.number()) },
      annotations: { readOnlyHint: true },
      scope: "admin:read",
      handler: async (ctx, args, user) =>
        await ctx.runQuery(internal.mcpOps.notificationsList, {
          userId: user.userId as Id<"users">,
          ...args,
        }),
    }),

    notifications_send: tool({
      description:
        'Envia uma notificação (sino) aos usuários com grant num client. Público: {"kind":"all"}, {"kind":"users","userIds":[...]} ou {"kind":"grants","profiles":[...],"permissions":[...]}. Link opcional https:// ou caminho /... Grava no audit log.',
      args: {
        clientId: v.id("clients"),
        title: v.string(),
        body: v.string(),
        link: v.optional(v.string()),
        audience: notificationAudience,
      },
      scope: "admin:write",
      handler: async (ctx, args, user) =>
        await ctx.runMutation(internal.mcpOps.notificationsSend, {
          userId: user.userId as Id<"users">,
          ...args,
        }),
    }),
  },
});

export const { getAuthRequest, listConnections, revokeConnection } = mcp.api({
  getUserId: async (ctx) => {
    const runQuery = (ctx as { runQuery?: ActionCtx["runQuery"] }).runQuery;
    if (!runQuery) return null;
    return await runQuery(internal.authSession.getVerifiedUserId, {});
  },
});

/** Conexão nova sobrevive à sessão: a temporária não cria (#31). */
export const { authorize, createApiKey } = mcp.api({
  getUserId: async (ctx) => {
    const runQuery = (ctx as { runQuery?: ActionCtx["runQuery"] }).runQuery;
    if (!runQuery) return null;
    return await runQuery(internal.authSession.getPermanentUserId, {});
  },
});
