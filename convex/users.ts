import { v } from "convex/values";
import { internalMutation } from "./_generated/server";

const vAuthMethodPayload = v.union(
  v.object({
    name: v.literal("emailPassword"),
    profile: v.object({}),
  }),
  v.object({
    name: v.literal("emailPasskey"),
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
