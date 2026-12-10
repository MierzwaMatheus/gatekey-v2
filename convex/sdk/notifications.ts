// Notificações para o SDK (`NotificationBell`). Só as do client do token e só as que o público
// (todos, usuários ou perfil/escopo) alcança com os grants do usuário NESTE client.
import { v } from "convex/values";
import { mutation, query } from "../_generated/server";
import { authenticateSdkToken } from "../lib/sdkAuth";
import { listForUser, markAllReadFor, setReadFor, unreadCountFor } from "../notifications";

const token = v.string();

export const list = query({
  args: { token, limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const reader = await authenticateSdkToken(ctx, args.token);
    return await listForUser(ctx, reader, args.limit);
  },
});

export const unreadCount = query({
  args: { token },
  handler: async (ctx, args) =>
    await unreadCountFor(ctx, await authenticateSdkToken(ctx, args.token)),
});

export const markRead = mutation({
  args: { token, notificationId: v.id("notifications"), isRead: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const reader = await authenticateSdkToken(ctx, args.token);
    await setReadFor(ctx, reader, args.notificationId, args.isRead ?? true);
  },
});

export const markAllRead = mutation({
  args: { token },
  handler: async (ctx, args) => {
    const reader = await authenticateSdkToken(ctx, args.token);
    return { marked: await markAllReadFor(ctx, reader) };
  },
});
