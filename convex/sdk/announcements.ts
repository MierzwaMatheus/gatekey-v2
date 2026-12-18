// Novidades para o SDK: só as do client do token, no público do usuário. `listUnread` (WhatsNew)
// traz só as vigentes não vistas; `list` (histórico) traz todas, lidas e não lidas.
import { v } from "convex/values";
import { mutation, query } from "../_generated/server";
import { listHistoryFor, listUnreadFor, markAnnouncementReadFor } from "../announcements";
import { authenticateSdkToken } from "../lib/sdkAuth";

export const listUnread = query({
  args: { token: v.string() },
  handler: async (ctx, args) =>
    await listUnreadFor(ctx, await authenticateSdkToken(ctx, args.token)),
});

/** Histórico (lidas e não lidas, inclusive vencidas), mais novas primeiro. */
export const list = query({
  args: { token: v.string() },
  handler: async (ctx, args) =>
    await listHistoryFor(ctx, await authenticateSdkToken(ctx, args.token)),
});

export const markRead = mutation({
  args: { token: v.string(), announcementId: v.id("announcements") },
  handler: async (ctx, args) => {
    const reader = await authenticateSdkToken(ctx, args.token);
    await markAnnouncementReadFor(ctx, reader, args.announcementId);
  },
});
