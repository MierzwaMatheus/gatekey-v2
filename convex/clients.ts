import { v } from "convex/values";
import { internalMutation, internalQuery, type QueryCtx } from "./_generated/server";
import { recordAudit } from "./audit";
import { generateClientId } from "./lib/clientIds";
import { fail } from "./lib/errors";
import { assertMappers } from "./lib/mappers";
import { assertRedirectUris, assertWebOrigins } from "./lib/redirectUris";
import { resolveSession } from "./lib/session";
import {
  actor,
  branding,
  clientSessionConfig,
  clientType,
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
    /** Só rótulo; o clientId é gerado. */
    name: v.string(),
    type: clientType,
    /** Hash gerado por `hashClientSecret` numa action; o secret em claro não entra aqui. */
    secretHash: v.optional(v.string()),
    redirectUris: v.array(v.string()),
    postLogoutRedirectUris: v.optional(v.array(v.string())),
    webOrigins: v.optional(v.array(v.string())),
    signupMode: v.optional(signupMode),
    defaultProfile: v.optional(v.string()),
    userPrefsMode: v.optional(userPrefsMode),
    session: v.optional(clientSessionConfig),
    mappers: v.optional(v.array(mapper)),
    branding: v.optional(branding),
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

    const mode = args.signupMode ?? "invite";
    if (args.defaultProfile !== undefined && mode !== "open") {
      fail("INVALID_DEFAULT_PROFILE", "defaultProfile só vale com signupMode open.");
    }

    // Valida o resultado combinado com os padrões do tenant.
    resolveSession(tenant.sessionDefaults, args.session);

    const mappers = args.mappers ?? [];
    assertMappers(mappers);

    const clientId = await newClientId(ctx);
    const id = await ctx.db.insert("clients", {
      tenantId: args.tenantId,
      clientId,
      name: args.name,
      type: args.type,
      secretHash: args.secretHash,
      redirectUris: args.redirectUris,
      postLogoutRedirectUris,
      webOrigins,
      signupMode: mode,
      defaultProfile: args.defaultProfile,
      userPrefsMode: args.userPrefsMode ?? "shared",
      session: args.session,
      mappers,
      branding: args.branding,
      disabled: false,
    });
    await recordAudit(ctx, {
      actor: args.actor,
      action: "client.created",
      target: { type: "client", id },
      tenantId: args.tenantId,
      clientId: id,
      details: { clientId, name: args.name, type: args.type },
    });
    return id;
  },
});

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
