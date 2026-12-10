import { v } from "convex/values";
import { internalMutation, internalQuery } from "./_generated/server";
import { recordAudit } from "./audit";
import { fail } from "./lib/errors";
import { actor } from "./lib/validators";

export const get = internalQuery({
  args: { userId: v.id("users") },
  handler: async (ctx, { userId }) =>
    await ctx.db
      .query("userProfiles")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .unique(),
});

/** Substitui o metadata inteiro (sem merge). */
export const setMetadata = internalMutation({
  args: { actor, userId: v.id("users"), metadata: v.record(v.string(), v.any()) },
  handler: async (ctx, { actor, userId, metadata }) => {
    if (!(await ctx.db.get("users", userId))) fail("NOT_FOUND", "Usuário não existe.");
    const current = await ctx.db
      .query("userProfiles")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .unique();
    const updatedAt = Date.now();
    if (current) {
      await ctx.db.patch("userProfiles", current._id, { metadata, updatedAt });
    } else {
      await ctx.db.insert("userProfiles", { userId, metadata, updatedAt });
    }
    await recordAudit(ctx, {
      actor,
      action: "user_profile.metadata_updated",
      target: { type: "user", id: userId },
      details: { keys: Object.keys(metadata) },
    });
  },
});
