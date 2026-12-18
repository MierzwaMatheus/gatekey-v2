import { v } from "convex/values";
import { internalMutation, internalQuery, type QueryCtx } from "./_generated/server";
import { getAccessSchema } from "./accessSchema";
import { recordAudit, withAuditOrigin } from "./audit";
import { isExclusiveProfile } from "./lib/accessSchemaRules";
import { assertPublicClientId, generateClientId } from "./lib/clientIds";
import { fail } from "./lib/errors";
import { assertLoginPageConfig } from "./lib/loginPage";
import { assertMappers } from "./lib/mappers";
import { assertManagementScopes } from "./lib/managementScopes";
import {
  assertBackchannelLogoutUri,
  assertRedirectUris,
  assertWebOrigins,
} from "./lib/redirectUris";
import { resolveSession } from "./lib/session";
import { assertCanEnableGoogle } from "./lib/googleLogin";
import {
  actor,
  branding,
  clientSessionConfig,
  clientType,
  loginPageConfig,
  mapper,
  signupMode,
  userPrefsMode,
} from "./lib/validators";

/** Tentativas de gerar um clientId livre; colisão com 119 bits é teórica. */
const CLIENT_ID_ATTEMPTS = 5;

export const create = internalMutation({
  args: {
    actor,
    tenantId: v.id("tenants"),
    /** Só rótulo. */
    name: v.string(),
    /** ID público legível (#25). Sem ele, gera um aleatório. */
    publicId: v.optional(v.string()),
    type: clientType,
    /** Hash gerado por `hashClientSecret` numa action; o secret em claro não entra aqui. */
    secretHash: v.optional(v.string()),
    redirectUris: v.array(v.string()),
    postLogoutRedirectUris: v.optional(v.array(v.string())),
    webOrigins: v.optional(v.array(v.string())),
    backchannelLogoutUri: v.optional(v.string()),
    backchannelOnGrantChange: v.optional(v.boolean()),
    allowGoogleLogin: v.optional(v.boolean()),
    /** Exige MFA na entrada do app (#30); só vale com o tenant em MFA opcional. */
    requireMfa: v.optional(v.boolean()),
    signupMode: v.optional(signupMode),
    defaultProfile: v.optional(v.string()),
    userPrefsMode: v.optional(userPrefsMode),
    session: v.optional(clientSessionConfig),
    mappers: v.optional(v.array(mapper)),
    managementScopes: v.optional(v.array(v.string())),
    branding: v.optional(branding),
    loginPage: v.optional(loginPageConfig),
    auditOrigin: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const tenant = await ctx.db.get("tenants", args.tenantId);
    if (!tenant) fail("NOT_FOUND", "Tenant não existe.");

    if (args.type === "confidential" && !args.secretHash) {
      fail("SECRET_REQUIRED", "Client confidencial precisa de secret.");
    }
    if (args.type === "public" && args.secretHash !== undefined) {
      fail("SECRET_NOT_ALLOWED", "Client público (SPA) não tem secret.");
    }

    assertRedirectUris(args.redirectUris, { required: true });
    const postLogoutRedirectUris = args.postLogoutRedirectUris ?? [];
    assertRedirectUris(postLogoutRedirectUris, { required: false });
    const webOrigins = args.webOrigins ?? [];
    assertWebOrigins(webOrigins);
    if (args.backchannelLogoutUri !== undefined) {
      assertBackchannelLogoutUri(args.backchannelLogoutUri);
    }

    const mode = args.signupMode ?? "invite";
    if (args.defaultProfile !== undefined && mode !== "open") {
      fail("INVALID_DEFAULT_PROFILE", "defaultProfile só vale com signupMode open.");
    }

    // Valida o resultado combinado com os padrões do tenant.
    resolveSession(tenant.sessionDefaults, args.session);
    if (args.allowGoogleLogin === true) assertCanEnableGoogle(tenant);

    const mappers = args.mappers ?? [];
    assertMappers(mappers);

    const managementScopes = [...new Set(args.managementScopes ?? [])];
    assertManagementScopes(managementScopes);
    if (managementScopes.length > 0 && args.type !== "confidential") {
      fail("MANAGEMENT_SCOPES_NOT_ALLOWED", "Só client confidencial usa a Management API.");
    }

    if (args.loginPage !== undefined) {
      assertLoginPageConfig(args.loginPage);
    }

    const clientId =
      args.publicId !== undefined
        ? await claimPublicId(ctx, args.publicId)
        : await newClientId(ctx);
    const id = await ctx.db.insert("clients", {
      tenantId: args.tenantId,
      clientId,
      name: args.name,
      type: args.type,
      secretHash: args.secretHash,
      redirectUris: args.redirectUris,
      postLogoutRedirectUris,
      webOrigins,
      backchannelLogoutUri: args.backchannelLogoutUri,
      backchannelOnGrantChange: args.backchannelOnGrantChange,
      allowGoogleLogin: args.allowGoogleLogin,
      requireMfa: args.requireMfa,
      signupMode: mode,
      defaultProfile: args.defaultProfile,
      userPrefsMode: args.userPrefsMode ?? "shared",
      session: args.session,
      mappers,
      managementScopes,
      branding: args.branding,
      loginPage: args.loginPage,
      disabled: false,
    });
    await recordAudit(ctx, {
      actor: args.actor,
      action: "client.created",
      target: { type: "client", id },
      tenantId: args.tenantId,
      clientId: id,
      details: withAuditOrigin({ clientId, name: args.name, type: args.type }, args.auditOrigin),
    });
    return id;
  },
});

/** Valida o ID público e confere que ninguém no GateKey usa (vai no `aud` e na URL). */
async function claimPublicId(ctx: QueryCtx, publicId: string): Promise<string> {
  assertPublicClientId(publicId);
  const taken = await ctx.db
    .query("clients")
    .withIndex("by_clientId", (q) => q.eq("clientId", publicId))
    .unique();
  if (taken) fail("CLIENT_ID_TAKEN", `O ID "${publicId}" já é de outro app.`);
  return publicId;
}

async function newClientId(ctx: QueryCtx): Promise<string> {
  for (let i = 0; i < CLIENT_ID_ATTEMPTS; i++) {
    const candidate = generateClientId();
    const taken = await ctx.db
      .query("clients")
      .withIndex("by_clientId", (q) => q.eq("clientId", candidate))
      .unique();
    if (!taken) return candidate;
  }
  fail("CLIENT_ID_EXHAUSTED", "Não foi possível gerar um clientId livre.");
}

export const getByClientId = internalQuery({
  args: { clientId: v.string() },
  handler: async (ctx, { clientId }) =>
    await ctx.db
      .query("clients")
      .withIndex("by_clientId", (q) => q.eq("clientId", clientId))
      .unique(),
});

export const listByTenant = internalQuery({
  args: { tenantId: v.id("tenants") },
  handler: async (ctx, { tenantId }) =>
    await ctx.db
      .query("clients")
      .withIndex("by_tenant", (q) => q.eq("tenantId", tenantId))
      .take(500),
});

export const getById = internalQuery({
  args: { clientId: v.id("clients") },
  handler: async (ctx, { clientId }) => await ctx.db.get("clients", clientId),
});

export const update = internalMutation({
  args: {
    actor,
    clientId: v.id("clients"),
    name: v.optional(v.string()),
    /** Troca o ID público (#25). Apps que usam o ID antigo param de logar. */
    publicId: v.optional(v.string()),
    redirectUris: v.optional(v.array(v.string())),
    postLogoutRedirectUris: v.optional(v.array(v.string())),
    webOrigins: v.optional(v.array(v.string())),
    /** `null` remove. */
    backchannelLogoutUri: v.optional(v.union(v.string(), v.null())),
    backchannelOnGrantChange: v.optional(v.boolean()),
    allowGoogleLogin: v.optional(v.boolean()),
    /** Exige MFA na entrada do app (#30); só vale com o tenant em MFA opcional. */
    requireMfa: v.optional(v.boolean()),
    signupMode: v.optional(signupMode),
    defaultProfile: v.optional(v.union(v.string(), v.null())),
    userPrefsMode: v.optional(userPrefsMode),
    session: v.optional(clientSessionConfig),
    mappers: v.optional(v.array(mapper)),
    managementScopes: v.optional(v.array(v.string())),
    branding: v.optional(branding),
    /** `null` remove a personalização da página de login. */
    loginPage: v.optional(v.union(loginPageConfig, v.null())),
    disabled: v.optional(v.boolean()),
    auditOrigin: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const client = await ctx.db.get("clients", args.clientId);
    if (!client) fail("NOT_FOUND", "Client não existe.");
    const tenant = await ctx.db.get("tenants", client.tenantId);
    if (!tenant) fail("NOT_FOUND", "Tenant não existe.");

    const patch: Partial<typeof client> = {};
    if (args.name !== undefined) patch.name = args.name;
    if (args.publicId !== undefined && args.publicId !== client.clientId) {
      patch.clientId = await claimPublicId(ctx, args.publicId);
    }
    if (args.redirectUris !== undefined) {
      assertRedirectUris(args.redirectUris, { required: true });
      patch.redirectUris = args.redirectUris;
    }
    if (args.postLogoutRedirectUris !== undefined) {
      assertRedirectUris(args.postLogoutRedirectUris, { required: false });
      patch.postLogoutRedirectUris = args.postLogoutRedirectUris;
    }
    if (args.webOrigins !== undefined) {
      assertWebOrigins(args.webOrigins);
      patch.webOrigins = args.webOrigins;
    }
    if (args.backchannelLogoutUri !== undefined) {
      if (args.backchannelLogoutUri === null) {
        patch.backchannelLogoutUri = undefined;
      } else {
        assertBackchannelLogoutUri(args.backchannelLogoutUri);
        patch.backchannelLogoutUri = args.backchannelLogoutUri;
      }
    }
    if (args.backchannelOnGrantChange !== undefined) {
      patch.backchannelOnGrantChange = args.backchannelOnGrantChange;
    }
    if (args.allowGoogleLogin !== undefined) {
      if (args.allowGoogleLogin) assertCanEnableGoogle(tenant);
      patch.allowGoogleLogin = args.allowGoogleLogin;
    }
    if (args.requireMfa !== undefined) patch.requireMfa = args.requireMfa;
    const nextSignupMode = args.signupMode ?? client.signupMode;
    if (args.signupMode !== undefined) {
      patch.signupMode = args.signupMode;
      if (args.signupMode === "invite" && args.defaultProfile === undefined) {
        patch.defaultProfile = undefined;
      }
    }
    const nextDefaultProfile =
      args.defaultProfile === null
        ? undefined
        : args.defaultProfile !== undefined
          ? args.defaultProfile
          : patch.defaultProfile !== undefined
            ? patch.defaultProfile
            : client.defaultProfile;
    if (args.defaultProfile !== undefined) {
      patch.defaultProfile = nextDefaultProfile;
    }
    if (nextDefaultProfile !== undefined && nextSignupMode !== "open") {
      fail("INVALID_DEFAULT_PROFILE", "defaultProfile só vale com signupMode open.");
    }
    if (nextDefaultProfile !== undefined) {
      const schema = await getAccessSchema(ctx, client._id);
      if (schema) {
        const p = schema.profiles.find((x) => x.key === nextDefaultProfile);
        if (!p || !isExclusiveProfile(p)) {
          fail(
            "INVALID_DEFAULT_PROFILE",
            `defaultProfile "${nextDefaultProfile}" precisa existir e não ter dimensões.`,
          );
        }
      }
    }
    if (args.userPrefsMode !== undefined) patch.userPrefsMode = args.userPrefsMode;
    if (args.session !== undefined) {
      resolveSession(tenant.sessionDefaults, args.session);
      patch.session = args.session;
    }
    if (args.mappers !== undefined) {
      assertMappers(args.mappers);
      patch.mappers = args.mappers;
    }
    if (args.managementScopes !== undefined) {
      const scopes = [...new Set(args.managementScopes)];
      assertManagementScopes(scopes);
      if (scopes.length > 0 && client.type !== "confidential" && !client.serverSecretHash) {
        fail(
          "MANAGEMENT_SCOPES_NOT_ALLOWED",
          "Só client confidencial ou app com credencial de servidor usa a Management API.",
        );
      }
      patch.managementScopes = scopes;
    }
    if (args.branding !== undefined) patch.branding = args.branding;
    if (args.loginPage !== undefined) {
      if (args.loginPage === null) {
        patch.loginPage = undefined;
      } else {
        assertLoginPageConfig(args.loginPage);
        patch.loginPage = args.loginPage;
      }
    }
    if (args.disabled !== undefined) patch.disabled = args.disabled;

    await ctx.db.patch("clients", client._id, patch);
    await recordAudit(ctx, {
      actor: args.actor,
      action: "client.updated",
      target: { type: "client", id: client._id },
      tenantId: client.tenantId,
      clientId: client._id,
      details: withAuditOrigin(
        {
          clientId: client.clientId,
          ...(patch.clientId ? { newClientId: patch.clientId } : {}),
          ...(patch.managementScopes ? { managementScopes: patch.managementScopes } : {}),
          ...(patch.requireMfa !== undefined ? { requireMfa: patch.requireMfa } : {}),
        },
        args.auditOrigin,
      ),
    });
    return client._id;
  },
});

export const rotateSecret = internalMutation({
  args: {
    actor,
    auditOrigin: v.optional(v.string()),
    clientId: v.id("clients"),
    secretHash: v.string(),
  },
  handler: async (ctx, { actor, auditOrigin, clientId, secretHash }) => {
    const client = await ctx.db.get("clients", clientId);
    if (!client) fail("NOT_FOUND", "Client não existe.");
    if (client.type !== "confidential") {
      fail("SECRET_NOT_ALLOWED", "Client público (SPA) não tem secret.");
    }
    await ctx.db.patch("clients", clientId, { secretHash });
    await recordAudit(ctx, {
      actor,
      action: "client.secret_rotated",
      target: { type: "client", id: clientId },
      tenantId: client.tenantId,
      clientId,
      details: withAuditOrigin({ clientId: client.clientId }, auditOrigin),
    });
    return clientId;
  },
});

/** Sessão efetiva do client: padrão do tenant + sobrescrita do client. */
export const effectiveSession = internalQuery({
  args: { clientId: v.id("clients") },
  handler: async (ctx, { clientId }) => {
    const client = await ctx.db.get("clients", clientId);
    if (!client) fail("NOT_FOUND", "Client não existe.");
    const tenant = await ctx.db.get("tenants", client.tenantId);
    if (!tenant) fail("NOT_FOUND", "Tenant não existe.");
    return resolveSession(tenant.sessionDefaults, client.session);
  },
});

/** Define (hash) ou remove (null) a credencial de servidor de um app público. */
export const setServerSecret = internalMutation({
  args: {
    actor,
    auditOrigin: v.optional(v.string()),
    clientId: v.id("clients"),
    serverSecretHash: v.union(v.string(), v.null()),
  },
  handler: async (ctx, { actor, auditOrigin, clientId, serverSecretHash }) => {
    const client = await ctx.db.get("clients", clientId);
    if (!client) fail("NOT_FOUND", "Client não existe.");
    if (client.type !== "public") {
      fail(
        "NOT_PUBLIC",
        "Credencial de servidor é só para app público; confidencial usa o secret.",
      );
    }
    await ctx.db.patch("clients", clientId, { serverSecretHash: serverSecretHash ?? undefined });
    await recordAudit(ctx, {
      actor,
      action: serverSecretHash ? "client.server_secret_rotated" : "client.server_secret_removed",
      target: { type: "client", id: clientId },
      tenantId: client.tenantId,
      clientId,
      details: auditOrigin ? { origin: auditOrigin } : undefined,
    });
  },
});
