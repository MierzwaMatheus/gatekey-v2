import type { AuthCore } from "@convex-dev/auth/server";
import { v } from "convex/values";
import { components, internal } from "./_generated/api";
import { mutation, query, type MutationCtx } from "./_generated/server";
import { assertPermanentSession, getVerifiedAuthUserId } from "./authSession";
import { normalizeEmail } from "./lib/emails";
import { getPrimaryEmail } from "./lib/userEmails";

const PASSKEY_SIGN_IN_PURPOSE = "gatekey:signIn";
const MAX_PASSKEYS_PER_USER = 20;
export const CEREMONY_TIMEOUT_MS = 4 * 60 * 1000;
const SUPPORTED_ALGORITHM_IDS = [-7, -257, -8] as const;

export function toBase64Url(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

const vCredentialDescriptorJSON = v.object({
  id: v.string(),
  type: v.literal("public-key"),
  transports: v.optional(v.array(v.string())),
});

const vCreationOptionsJSON = v.object({
  rp: v.object({ id: v.string(), name: v.string() }),
  user: v.object({
    id: v.string(),
    name: v.string(),
    displayName: v.string(),
  }),
  challenge: v.string(),
  pubKeyCredParams: v.array(v.object({ alg: v.number(), type: v.literal("public-key") })),
  timeout: v.number(),
  excludeCredentials: v.array(vCredentialDescriptorJSON),
  authenticatorSelection: v.object({
    residentKey: v.literal("required"),
    requireResidentKey: v.literal(true),
    userVerification: v.literal("required"),
  }),
  attestation: v.literal("none"),
  extensions: v.object({}),
});

export const vRequestOptionsJSON = v.object({
  challenge: v.string(),
  timeout: v.number(),
  rpId: v.string(),
  allowCredentials: v.array(vCredentialDescriptorJSON),
  userVerification: v.literal("required"),
});

const vRegistrationResponseJSON = v.object({
  id: v.string(),
  rawId: v.string(),
  response: v.object({
    clientDataJSON: v.string(),
    attestationObject: v.string(),
    transports: v.optional(v.array(v.string())),
  }),
  clientExtensionResults: v.object({}),
  type: v.literal("public-key"),
});

export const vAuthenticationResponseJSON = v.object({
  id: v.string(),
  rawId: v.string(),
  response: v.object({
    clientDataJSON: v.string(),
    authenticatorData: v.string(),
    signature: v.string(),
    userHandle: v.optional(v.string()),
  }),
  clientExtensionResults: v.object({}),
  type: v.literal("public-key"),
});

type CredentialDescriptor = {
  id: ArrayBuffer;
  transports?: string[];
};

export function toDescriptorsJSON(credentials: CredentialDescriptor[]) {
  return credentials.map(({ id, transports }) => ({
    id: toBase64Url(id),
    type: "public-key" as const,
    ...(transports !== undefined ? { transports } : {}),
  }));
}

type TokenBundle = {
  accessToken: string;
  refreshToken: string;
  refreshTokenExpiresAt: number;
  userId: string;
};

type AuthMutationBuilder = <Args extends Record<string, unknown>, Res>(fn: {
  args: Record<string, unknown>;
  returns?: unknown;
  handler: (
    ctx: MutationCtx & {
      convexAuth: {
        completeSignIn: (args: {
          userId: string;
          profile: Record<string, never>;
          authenticatedBy: object;
        }) => Promise<TokenBundle>;
      };
    },
    args: Args,
  ) => Promise<Res>;
}) => ReturnType<typeof mutation>;

type BindableCore = AuthCore<"users"> & {
  bindMethod: (options: {
    name: "emailPasskey";
    createUser: typeof internal.users.createUser;
    onSignIn?: typeof internal.users.onSignIn;
  }) => { authMutation: AuthMutationBuilder };
};

export type EmailPasskeyConfig = {
  rpId: string;
  rpName: string;
  origin: string | string[];
};

/**
 * Passkey (WebAuthn) vinculado à identidade por e-mail do GateKey v2,
 * usando o componente oficial `components.authPasskey` do `@convex-dev/auth` 2.x.
 *
 * - Registro e gerenciamento exigem sessão totalmente autenticada (não pendente de MFA).
 * - Login por passkey (por e-mail ou discoverable) cria sessão com `authMethod: "emailPasskey"`
 *   e dispensa MFA (decisão #5).
 */
export function setupEmailPasskey(core: AuthCore<"users">, config: EmailPasskeyConfig) {
  const { authMutation } = (core as unknown as BindableCore).bindMethod({
    name: "emailPasskey",
    createUser: internal.users.createUser,
    onSignIn: internal.users.onSignIn,
  });

  const startPasskeyRegistration = mutation({
    args: {},
    returns: v.union(
      v.object({
        success: v.literal(true),
        options: vCreationOptionsJSON,
      }),
      v.object({
        success: v.literal(false),
        userError: v.union(
          v.object({ error: v.literal("NOT_LOGGED_IN") }),
          v.object({ error: v.literal("TOO_MANY_PASSKEYS") }),
          v.object({ error: v.literal("EMAIL_REQUIRED") }),
        ),
      }),
    ),
    handler: async (ctx) => {
      await assertPermanentSession(ctx);
      const userId = await getVerifiedAuthUserId(ctx);
      if (userId === null) {
        return {
          success: false as const,
          userError: { error: "NOT_LOGGED_IN" as const },
        };
      }

      const existing = await ctx.runQuery(components.authPasskey.registration.listPasskeys, {
        userId,
      });
      if (existing.length >= MAX_PASSKEYS_PER_USER) {
        return {
          success: false as const,
          userError: { error: "TOO_MANY_PASSKEYS" as const },
        };
      }

      const email = await getPrimaryEmail(ctx, userId);
      if (email === null) {
        return {
          success: false as const,
          userError: { error: "EMAIL_REQUIRED" as const },
        };
      }

      const { challenge, userHandle, excludeCredentials } = await ctx.runMutation(
        components.authPasskey.registration.startRegistrationForExistingUser,
        { verifiedUserId: userId },
      );

      return {
        success: true as const,
        options: {
          rp: { id: config.rpId, name: config.rpName },
          user: {
            id: toBase64Url(userHandle),
            name: email,
            displayName: email,
          },
          challenge: toBase64Url(challenge),
          pubKeyCredParams: SUPPORTED_ALGORITHM_IDS.map((alg) => ({
            alg,
            type: "public-key" as const,
          })),
          timeout: CEREMONY_TIMEOUT_MS,
          excludeCredentials: toDescriptorsJSON(excludeCredentials),
          authenticatorSelection: {
            residentKey: "required" as const,
            requireResidentKey: true as const,
            userVerification: "required" as const,
          },
          attestation: "none" as const,
          extensions: {},
        },
      };
    },
  });

  const finishPasskeyRegistration = mutation({
    args: {
      response: vRegistrationResponseJSON,
      name: v.optional(v.string()),
    },
    handler: async (ctx, args) => {
      await assertPermanentSession(ctx);
      const userId = await getVerifiedAuthUserId(ctx);
      if (userId === null) {
        return {
          success: false as const,
          userError: { error: "NOT_LOGGED_IN" as const },
        };
      }

      const existing = await ctx.runQuery(components.authPasskey.registration.listPasskeys, {
        userId,
      });
      if (existing.length >= MAX_PASSKEYS_PER_USER) {
        return {
          success: false as const,
          userError: { error: "TOO_MANY_PASSKEYS" as const },
        };
      }

      const result = await ctx.runMutation(
        components.authPasskey.registration._internal_dangerous_finishRegistrationForExistingUser,
        {
          expectedRpId: config.rpId,
          expectedOrigin: config.origin,
          verifiedUserId: userId,
          response: args.response,
          name: args.name ?? "Passkey",
        },
      );
      if (!result.success) {
        return { success: false as const, userError: result.userError };
      }
      return { success: true as const, passkeyId: result.passkeyId };
    },
  });

  const listPasskeys = query({
    args: {},
    returns: v.array(
      v.object({
        passkeyId: v.string(),
        name: v.optional(v.string()),
        credentialId: v.string(),
        createdAt: v.number(),
      }),
    ),
    handler: async (ctx) => {
      const userId = await getVerifiedAuthUserId(ctx);
      if (userId === null) {
        return [];
      }
      return await ctx.runQuery(components.authPasskey.registration.listPasskeys, { userId });
    },
  });

  const renamePasskey = mutation({
    args: {
      passkeyId: v.string(),
      name: v.string(),
    },
    handler: async (ctx, args) => {
      await assertPermanentSession(ctx);
      const userId = await getVerifiedAuthUserId(ctx);
      if (userId === null) {
        return {
          success: false as const,
          userError: { error: "NOT_LOGGED_IN" as const },
        };
      }
      return await ctx.runMutation(components.authPasskey.registration.renamePasskey, {
        userId,
        passkeyId: args.passkeyId,
        name: args.name,
      });
    },
  });

  const removePasskey = mutation({
    args: {
      passkeyId: v.string(),
    },
    handler: async (ctx, args) => {
      await assertPermanentSession(ctx);
      const userId = await getVerifiedAuthUserId(ctx);
      if (userId === null) {
        return {
          success: false as const,
          userError: { error: "NOT_LOGGED_IN" as const },
        };
      }
      return await ctx.runMutation(components.authPasskey.registration.deletePasskey, {
        userId,
        passkeyId: args.passkeyId,
      });
    },
  });

  const startPasskeySignIn = mutation({
    args: {
      email: v.optional(v.string()),
    },
    returns: v.union(
      v.object({
        success: v.literal(true),
        options: vRequestOptionsJSON,
      }),
      v.object({
        success: v.literal(false),
        userError: v.union(
          v.object({ error: v.literal("EMAIL_NOT_FOUND") }),
          v.object({ error: v.literal("RATE_LIMITED"), retryAfterMs: v.number() }),
        ),
      }),
    ),
    handler: async (ctx, args) => {
      let userId: string | undefined;
      if (args.email !== undefined) {
        const lookup = await ctx.runMutation(components.authEmail.verifiedEmails.lookupEmail, {
          email: args.email,
        });
        if (lookup.success) {
          userId = lookup.userId;
        } else {
          // Conta só com Google (#28): o e-mail mora em `googleIdentities`.
          const google =
            lookup.userError.error === "EMAIL_NOT_FOUND"
              ? await ctx.db
                  .query("googleIdentities")
                  .withIndex("by_email", (q) => q.eq("email", normalizeEmail(args.email!)))
                  .first()
              : null;
          if (google === null) {
            return { success: false as const, userError: lookup.userError };
          }
          userId = google.userId;
        }
      }

      const { challenge, allowCredentials } = await ctx.runMutation(
        components.authPasskey.authentication.startAuthentication,
        userId !== undefined
          ? { purpose: PASSKEY_SIGN_IN_PURPOSE, userId }
          : { purpose: PASSKEY_SIGN_IN_PURPOSE },
      );

      return {
        success: true as const,
        options: {
          challenge: toBase64Url(challenge),
          timeout: CEREMONY_TIMEOUT_MS,
          rpId: config.rpId,
          allowCredentials: toDescriptorsJSON(allowCredentials),
          userVerification: "required" as const,
        },
      };
    },
  });

  const finishPasskeySignIn = authMutation<
    { response: typeof vAuthenticationResponseJSON.type },
    { status: "complete"; tokens: TokenBundle } | { status: "error"; userError: { error: string } }
  >({
    args: {
      response: vAuthenticationResponseJSON,
    },
    handler: async (ctx, args) => {
      const verified = await ctx.runMutation(
        components.authPasskey.authentication.finishAuthentication,
        {
          purpose: PASSKEY_SIGN_IN_PURPOSE,
          expectedRpId: config.rpId,
          expectedOrigin: config.origin,
          response: args.response,
        },
      );
      if (!verified.success) {
        return { status: "error" as const, userError: verified.userError };
      }

      const tokens = await ctx.convexAuth.completeSignIn({
        userId: verified.userId,
        profile: {},
        authenticatedBy: components.authPasskey,
      });

      return { status: "complete" as const, tokens };
    },
  });

  return {
    startPasskeyRegistration,
    finishPasskeyRegistration,
    listPasskeys,
    renamePasskey,
    removePasskey,
    startPasskeySignIn,
    finishPasskeySignIn,
  };
}
