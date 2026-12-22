import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { action, mutation, query } from "../_generated/server";
import { generateClientSecret, hashClientSecret } from "../lib/clientSecret";
import {
  branding,
  clientSessionConfig,
  clientType,
  loginPageConfig,
  mapper,
  signupMode,
  userPrefsMode,
} from "../lib/validators";
import { assertCanGrantProfiles, requireClientAdmin, requireTenantAdmin, userActor } from "./auth";

export type PublicClient = Omit<Doc<"clients">, "secretHash" | "serverSecretHash"> & {
  hasSecret: boolean;
  hasServerSecret: boolean;
};

export function toPublicClient(doc: Doc<"clients">): PublicClient {
  const { secretHash, serverSecretHash, ...rest } = doc;
  return { ...rest, hasSecret: Boolean(secretHash), hasServerSecret: Boolean(serverSecretHash) };
}

export const listByTenant = query({
  args: { tenantId: v.id("tenants") },
  handler: async (ctx, { tenantId }): Promise<PublicClient[]> => {
    await requireTenantAdmin(ctx, tenantId);
    const docs = await ctx.runQuery(internal.clients.listByTenant, { tenantId });
    return docs.map(toPublicClient);
  },
});

export const create = action({
  args: {
    tenantId: v.id("tenants"),
    name: v.string(),
    /** ID público legível (ex.: myshort): vai na URL de login e no `aud`. */
    publicId: v.string(),
    type: clientType,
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
  },
  handler: async (
    ctx,
    args,
  ): Promise<{ id: Id<"clients">; clientId: string; secret: string | null }> => {
    const { userId } = await ctx.runQuery(internal.admin.auth.assertTenantAdmin, {
      tenantId: args.tenantId,
    });
    if (args.type === "confidential") {
      await ctx.runQuery(internal.authSession.requirePermanentSession, {});
    }
    let secret: string | null = null;
    let secretHash: string | undefined;
    if (args.type === "confidential") {
      secret = generateClientSecret();
      secretHash = await hashClientSecret(secret);
    }
    const id = await ctx.runMutation(internal.clients.create, {
      actor: userActor(userId),
      ...args,
      secretHash,
    });
    const doc = await ctx.runQuery(internal.clients.getById, { clientId: id });
    return { id, clientId: doc!.clientId, secret };
  },
});

export const update = mutation({
  args: {
    clientId: v.id("clients"),
    name: v.optional(v.string()),
    /** Troca o ID público. Apps que usam o ID antigo param de logar. */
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
    loginPage: v.optional(v.union(loginPageConfig, v.null())),
    disabled: v.optional(v.boolean()),
  },
  handler: async (ctx, args): Promise<Id<"clients">> => {
    const { userId } = await requireClientAdmin(ctx, args.clientId);
    if (args.defaultProfile) {
      await assertCanGrantProfiles(ctx, args.clientId, [args.defaultProfile]);
    }
    return await ctx.runMutation(internal.clients.update, {
      actor: userActor(userId),
      ...args,
    });
  },
});

/**
 * Gera (ou troca) a credencial de servidor de um app público e libera os escopos de gestão
 * pedidos (padrão: ler grants). O segredo volta uma única vez.
 */
export const rotateServerSecret = action({
  args: { clientId: v.id("clients"), managementScopes: v.optional(v.array(v.string())) },
  handler: async (ctx, { clientId, managementScopes }): Promise<{ secret: string }> => {
    const { userId } = await ctx.runQuery(internal.admin.auth.assertClientAdmin, { clientId });
    await ctx.runQuery(internal.authSession.requirePermanentSession, {});
    const secret = generateClientSecret();
    await ctx.runMutation(internal.clients.setServerSecret, {
      actor: userActor(userId),
      clientId,
      serverSecretHash: await hashClientSecret(secret),
    });
    await ctx.runMutation(internal.clients.update, {
      actor: userActor(userId),
      clientId,
      managementScopes: managementScopes ?? ["grants:read"],
    });
    return { secret };
  },
});

/** Remove a credencial de servidor: o backend do app perde o acesso à API de gestão. */
export const removeServerSecret = action({
  args: { clientId: v.id("clients") },
  handler: async (ctx, { clientId }) => {
    const { userId } = await ctx.runQuery(internal.admin.auth.assertClientAdmin, { clientId });
    await ctx.runMutation(internal.clients.update, {
      actor: userActor(userId),
      clientId,
      managementScopes: [],
    });
    await ctx.runMutation(internal.clients.setServerSecret, {
      actor: userActor(userId),
      clientId,
      serverSecretHash: null,
    });
  },
});

export const rotateSecret = action({
  args: { clientId: v.id("clients") },
  handler: async (ctx, { clientId }): Promise<{ secret: string }> => {
    const { userId } = await ctx.runQuery(internal.admin.auth.assertClientAdmin, { clientId });
    await ctx.runQuery(internal.authSession.requirePermanentSession, {});
    const secret = generateClientSecret();
    const secretHash = await hashClientSecret(secret);
    await ctx.runMutation(internal.clients.rotateSecret, {
      actor: userActor(userId),
      clientId,
      secretHash,
    });
    return { secret };
  },
});
