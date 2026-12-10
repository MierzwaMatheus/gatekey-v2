// Novidades para o SDK (`WhatsNew`): só as do client do token, vigentes, no público do usuário.
import { v } from "convex/values";
import { mutation, query } from "../_generated/server";
import { listUnreadFor, markAnnouncementReadFor } from "../announcements";
import { authenticateSdkToken } from "../lib/sdkAuth";

export const listUnread = query({
  args: { token: v.string() },
  handler: async (ctx, args) =>
    await listUnreadFor(ctx, await authenticateSdkToken(ctx, args.token)),
});

export const markRead = mutation({
  args: { token: v.string(), announcementId: v.id("announcements") },
  handler: async (ctx, args) => {
    const reader = await authenticateSdkToken(ctx, args.token);
    await markAnnouncementReadFor(ctx, reader, args.announcementId);
  },
});
