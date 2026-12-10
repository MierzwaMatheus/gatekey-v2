// Notificações no painel /admin (T15): mesmo núcleo da Management API (#23), com ator usuário.
import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { mutation, query } from "../_generated/server";
import { notificationAudience } from "../schema/notifications";
import { requireClientAdmin, userActor } from "./auth";

export const listByClient = query({
  args: { clientId: v.id("clients"), limit: v.optional(v.number()) },
  handler: async (ctx, { clientId, limit }) => {
    await requireClientAdmin(ctx, clientId);
    return await ctx.db
      .query("notifications")
      .withIndex("by_client_createdAt", (q) => q.eq("clientId", clientId))
      .order("desc")
      .take(Math.min(Math.max(limit ?? 50, 1), 200));
  },
});

export const send = mutation({
  args: {
    clientId: v.id("clients"),
    title: v.string(),
    body: v.string(),
    link: v.optional(v.string()),
    audience: notificationAudience,
  },
  handler: async (
    ctx,
    args,
  ): Promise<{ notificationId: Id<"notifications">; recipientCount: number }> => {
    const { userId } = await requireClientAdmin(ctx, args.clientId);
    return await ctx.runMutation(internal.notifications.create, {
      actor: userActor(userId),
      ...args,
    });
  },
});
