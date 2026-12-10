// Novidades no painel /admin (T15): admin do tenant do client ou super admin.
import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { mutation, query } from "../_generated/server";
import { listAllByClient } from "../announcements";
import { fail } from "../lib/errors";
import { notificationAudience } from "../schema/notifications";
import { requireClientAdmin, userActor } from "./auth";

const fields = {
  title: v.string(),
  description: v.string(),
  link: v.optional(v.string()),
  imageStorageIds: v.array(v.id("_storage")),
  audience: notificationAudience,
  expiresAt: v.number(),
};

export const listByClient = query({
  args: { clientId: v.id("clients") },
  handler: async (ctx, { clientId }) => {
    await requireClientAdmin(ctx, clientId);
    return await listAllByClient(ctx, clientId);
  },
});

export const create = mutation({
  args: { clientId: v.id("clients"), ...fields },
  handler: async (
    ctx,
    args,
  ): Promise<{ announcementId: Id<"announcements">; recipientCount: number }> => {
    const { userId } = await requireClientAdmin(ctx, args.clientId);
    return await ctx.runMutation(internal.announcements.create, {
      actor: userActor(userId),
      ...args,
    });
  },
});

export const update = mutation({
  args: { announcementId: v.id("announcements"), ...fields },
  handler: async (
    ctx,
    args,
  ): Promise<{ announcementId: Id<"announcements">; recipientCount: number }> => {
    const existing = await ctx.db.get("announcements", args.announcementId);
    if (!existing) fail("NOT_FOUND", "Novidade não encontrada.");
    const { userId } = await requireClientAdmin(ctx, existing.clientId);
    return await ctx.runMutation(internal.announcements.update, {
      actor: userActor(userId),
      ...args,
    });
  },
});

export const remove = mutation({
  args: { announcementId: v.id("announcements") },
  handler: async (ctx, { announcementId }): Promise<void> => {
    const existing = await ctx.db.get("announcements", announcementId);
    if (!existing) fail("NOT_FOUND", "Novidade não encontrada.");
    const { userId } = await requireClientAdmin(ctx, existing.clientId);
    await ctx.runMutation(internal.announcements.remove, {
      actor: userActor(userId),
      announcementId,
    });
  },
});

export const generateImageUploadUrl = mutation({
  args: { clientId: v.id("clients") },
  handler: async (ctx, { clientId }) => {
    await requireClientAdmin(ctx, clientId);
    return await ctx.storage.generateUploadUrl();
  },
});
