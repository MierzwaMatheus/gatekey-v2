import { v } from "convex/values";
import { internalMutation } from "./_generated/server";
import { fail } from "./lib/errors";
import { normalizeEmail } from "./lib/emails";
import { findUserIdByEmail } from "./lib/userEmails";

/** Perfil que o método `google` do Convex Auth entrega (vGoogleProfile). */
const vGoogleProfile = v.object({
  id: v.string(),
  email: v.optional(v.string()),
  emailVerified: v.boolean(),
  hostedDomain: v.optional(v.string()),
  name: v.optional(v.string()),
  picture: v.optional(v.string()),
});

const vAuthMethodPayload = v.union(
  v.object({
    name: v.literal("emailPassword"),
    profile: v.object({}),
  }),
  v.object({
    name: v.literal("emailPasskey"),
    profile: v.object({}),
  }),
  v.object({
    name: v.literal("google"),
    profile: vGoogleProfile,
  }),
  v.object({
    name: v.literal("phone"),
    profile: v.object({}),
  }),
);

export const createUser = internalMutation({
  args: {
    method: vAuthMethodPayload,
  },
  returns: v.id("users"),
  handler: async (ctx) => {
    return await ctx.db.insert("users", {
      createdAt: Date.now(),
    });
  },
});

export const onSignIn = internalMutation({
  args: {
    method: vAuthMethodPayload,
    userId: v.id("users"),
  },
  returns: v.null(),
  handler: async (ctx, { method, userId }) => {
    await ctx.db.patch("users", userId, {
      lastSignInAt: Date.now(),
      lastSignInMethod: method.name,
    });
    return null;
  },
});

/**
 * Primeira entrada de uma conta Google (#28). E-mail verificado de uma conta que já
 * existe → devolve essa conta (vínculo); senão cria o usuário. Nos dois casos guarda a
 * identidade Google, que é de onde sai o e-mail de quem só tem Google.
 */
export const createUserGoogle = internalMutation({
  args: {
    method: v.object({ name: v.literal("google"), profile: vGoogleProfile }),
  },
  returns: v.id("users"),
  handler: async (ctx, { method: { profile } }) => {
    if (!profile.emailVerified || profile.email === undefined) {
      fail("GOOGLE_EMAIL_NOT_VERIFIED", "O Google não confirmou este e-mail.");
    }
    const email = normalizeEmail(profile.email);
    const existing = await findUserIdByEmail(ctx, email);
    if (existing !== null && (await ctx.db.get("users", existing))?.googleLinkBlocked === true) {
      fail(
        "GOOGLE_LINK_BLOCKED",
        "O Google foi desconectado desta conta. Entre com senha ou passkey e conecte de novo.",
      );
    }
    const userId = existing ?? (await ctx.db.insert("users", { createdAt: Date.now() }));
    await ctx.db.insert("googleIdentities", {
      userId,
      sub: profile.id,
      email,
      createdAt: Date.now(),
    });
    return userId;
  },
});
