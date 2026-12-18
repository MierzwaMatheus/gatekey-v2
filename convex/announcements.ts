// Novidades ("what's new") por client (#22), portadas do `packages/user-prefs`: `targetApps` virou
// o client e o público é o mesmo das notificações (todos com grant, usuários, perfil/escopo).
// Núcleo interno usado pelo painel (/admin), pelo MCP e, na leitura, pelo SDK (`WhatsNew`).
import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import {
  internalMutation,
  internalQuery,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { recordAudit, withAuditOrigin } from "./audit";
import { fail } from "./lib/errors";
import { userMatchesAudience } from "./lib/notificationAudience";
import { actor } from "./lib/validators";
import { assertAudience, assertText, type NotificationReader } from "./notifications";
import { notificationAudience } from "./schema/notifications";

export const MAX_IMAGES = 5;
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const YEAR = 366 * 24 * 60 * 60 * 1000;

const fields = {
  title: v.string(),
  description: v.string(),
  link: v.optional(v.string()),
  imageStorageIds: v.array(v.id("_storage")),
  audience: notificationAudience,
  expiresAt: v.number(),
};

async function loadClient(ctx: QueryCtx, clientId: Id<"clients">) {
  const client = await ctx.db.get("clients", clientId);
  if (!client) fail("NOT_FOUND", "Client não existe.");
  if (client.disabled) fail("CLIENT_DISABLED", "Client desativado.");
  return client;
}

async function validate(
  ctx: QueryCtx,
  client: Doc<"clients">,
  args: {
    title: string;
    description: string;
    link?: string;
    imageStorageIds: Id<"_storage">[];
    audience: Doc<"announcements">["audience"];
    expiresAt: number;
  },
): Promise<number> {
  assertText(args.title, args.description, args.link);
  const now = Date.now();
  if (args.expiresAt <= now) fail("INVALID_ANNOUNCEMENT", "O prazo tem de estar no futuro.");
  if (args.expiresAt > now + YEAR) fail("INVALID_ANNOUNCEMENT", "O prazo vai até 1 ano.");
  if (args.imageStorageIds.length > MAX_IMAGES) {
    fail("INVALID_ANNOUNCEMENT", `No máximo ${MAX_IMAGES} imagens.`);
  }
  for (const id of args.imageStorageIds) {
    const meta = await ctx.db.system.get("_storage", id);
    if (!meta?.contentType?.startsWith("image/") || meta.size > MAX_IMAGE_BYTES) {
      fail("INVALID_ANNOUNCEMENT", "Cada imagem tem de ser uma imagem de até 5 MB.");
    }
  }
  return await assertAudience(ctx, client, args.audience);
}

async function withImageUrls(ctx: QueryCtx, doc: Doc<"announcements">) {
  const imageUrls = await Promise.all(doc.imageStorageIds.map((id) => ctx.storage.getUrl(id)));
  return { ...doc, imageUrls: imageUrls.filter((u): u is string => u !== null) };
}

function normalizeAudience(
  audience: Doc<"announcements">["audience"],
): Doc<"announcements">["audience"] {
  if (audience.kind !== "grants") return audience;
  return {
    kind: "grants",
    profiles: audience.profiles,
    permissions: audience.permissions ?? [],
  };
}

export const create = internalMutation({
  args: { actor, auditOrigin: v.optional(v.string()), clientId: v.id("clients"), ...fields },
  handler: async (ctx, { actor, auditOrigin, clientId, ...args }) => {
    const client = await loadClient(ctx, clientId);
    const audience = normalizeAudience(args.audience);
    const recipientCount = await validate(ctx, client, { ...args, audience });
    const announcementId = await ctx.db.insert("announcements", {
      tenantId: client.tenantId,
      clientId: client._id,
      ...args,
      audience,
      title: args.title.trim(),
      createdAt: Date.now(),
      createdBy: actor,
    });
    await recordAudit(ctx, {
      actor,
      action: "announcement.created",
      target: { type: "announcement", id: announcementId },
      tenantId: client.tenantId,
      clientId: client._id,
      details: withAuditOrigin(
        { title: args.title.trim(), audience: args.audience.kind, recipientCount },
        auditOrigin,
      ),
    });
    return { announcementId, recipientCount };
  },
});

export const update = internalMutation({
  args: {
    actor,
    auditOrigin: v.optional(v.string()),
    announcementId: v.id("announcements"),
    ...fields,
  },
  handler: async (ctx, { actor, auditOrigin, announcementId, ...args }) => {
    const existing = await ctx.db.get("announcements", announcementId);
    if (!existing) fail("NOT_FOUND", "Novidade não encontrada.");
    const client = await loadClient(ctx, existing.clientId);
    const audience = normalizeAudience(args.audience);
    const recipientCount = await validate(ctx, client, { ...args, audience });
    // Imagem pertence a uma novidade só: a que saiu vai embora do storage.
    for (const id of existing.imageStorageIds) {
      if (!args.imageStorageIds.includes(id)) await ctx.storage.delete(id);
    }
    await ctx.db.patch("announcements", announcementId, {
      ...args,
      audience,
      title: args.title.trim(),
      link: args.link,
      updatedAt: Date.now(),
    });
    await recordAudit(ctx, {
      actor,
      action: "announcement.updated",
      target: { type: "announcement", id: announcementId },
      tenantId: client.tenantId,
      clientId: client._id,
      details: withAuditOrigin(
        { title: args.title.trim(), audience: args.audience.kind, recipientCount },
        auditOrigin,
      ),
    });
    return { announcementId, recipientCount };
  },
});

export const remove = internalMutation({
  args: { actor, auditOrigin: v.optional(v.string()), announcementId: v.id("announcements") },
  handler: async (ctx, { actor, auditOrigin, announcementId }) => {
    const existing = await ctx.db.get("announcements", announcementId);
    if (!existing) fail("NOT_FOUND", "Novidade não encontrada.");
    for (const id of existing.imageStorageIds) await ctx.storage.delete(id);
    const reads = await ctx.db
      .query("announcementReads")
      .withIndex("by_announcement", (q) => q.eq("announcementId", announcementId))
      .collect();
    for (const r of reads) await ctx.db.delete("announcementReads", r._id);
    await ctx.db.delete("announcements", announcementId);
    await recordAudit(ctx, {
      actor,
      action: "announcement.deleted",
      target: { type: "announcement", id: announcementId },
      tenantId: existing.tenantId,
      clientId: existing.clientId,
      details: withAuditOrigin({ title: existing.title }, auditOrigin),
    });
  },
});

/** Todas as novidades do client (inclusive vencidas), mais novas primeiro: painel e MCP. */
export async function listAllByClient(ctx: QueryCtx, clientId: Id<"clients">, limit = 100) {
  const docs = await ctx.db
    .query("announcements")
    .withIndex("by_client_expiresAt", (q) => q.eq("clientId", clientId))
    .collect();
  docs.sort((a, b) => b.createdAt - a.createdAt);
  return await Promise.all(docs.slice(0, limit).map((d) => withImageUrls(ctx, d)));
}

export const listByClient = internalQuery({
  args: { clientId: v.id("clients"), limit: v.optional(v.number()) },
  handler: async (ctx, { clientId, limit }) => await listAllByClient(ctx, clientId, limit),
});

// ---------------------------------------------------------------------------
// Leitura pelo SDK
// ---------------------------------------------------------------------------

async function readRow(ctx: QueryCtx, userId: Id<"users">, announcementId: Id<"announcements">) {
  return await ctx.db
    .query("announcementReads")
    .withIndex("by_user_announcement", (q) =>
      q.eq("userId", userId).eq("announcementId", announcementId),
    )
    .unique();
}

/** Novidades vigentes do client, para o usuário e ainda não vistas; mais antigas primeiro. */
export async function listUnreadFor(ctx: QueryCtx, reader: NotificationReader) {
  const active = await ctx.db
    .query("announcements")
    .withIndex("by_client_expiresAt", (q) =>
      q.eq("clientId", reader.client._id).gt("expiresAt", Date.now()),
    )
    .collect();
  const unread: Doc<"announcements">[] = [];
  for (const a of active) {
    if (!userMatchesAudience(a.audience, reader.userId, reader.grants)) continue;
    if (await readRow(ctx, reader.userId, a._id)) continue;
    unread.push(a);
  }
  unread.sort((a, b) => a.createdAt - b.createdAt);
  return await Promise.all(
    unread.map(async (a) => {
      const { imageUrls } = await withImageUrls(ctx, a);
      return {
        _id: a._id,
        title: a.title,
        description: a.description,
        link: a.link,
        imageUrls,
        createdAt: a.createdAt,
      };
    }),
  );
}

/** Limite do histórico do SDK: as mais recentes. */
export const HISTORY_LIMIT = 50;

/**
 * Histórico de novidades do client para o usuário: lidas e não lidas, inclusive as vencidas (o
 * prazo só tira a novidade do `WhatsNew`), mais novas primeiro, no máximo `HISTORY_LIMIT`.
 * Novidade apagada some daqui também.
 */
export async function listHistoryFor(ctx: QueryCtx, reader: NotificationReader) {
  const all = await ctx.db
    .query("announcements")
    .withIndex("by_client_expiresAt", (q) => q.eq("clientId", reader.client._id))
    .collect();
  const mine = all
    .filter((a) => userMatchesAudience(a.audience, reader.userId, reader.grants))
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, HISTORY_LIMIT);
  return await Promise.all(
    mine.map(async (a) => {
      const { imageUrls } = await withImageUrls(ctx, a);
      return {
        _id: a._id,
        title: a.title,
        description: a.description,
        link: a.link,
        imageUrls,
        createdAt: a.createdAt,
        isRead: (await readRow(ctx, reader.userId, a._id)) !== null,
      };
    }),
  );
}

export async function markAnnouncementReadFor(
  ctx: MutationCtx,
  reader: NotificationReader,
  announcementId: Id<"announcements">,
): Promise<void> {
  const a = await ctx.db.get("announcements", announcementId);
  if (
    !a ||
    a.clientId !== reader.client._id ||
    !userMatchesAudience(a.audience, reader.userId, reader.grants)
  ) {
    fail("NOT_FOUND", "Novidade não encontrada.");
  }
  if (await readRow(ctx, reader.userId, announcementId)) return;
  await ctx.db.insert("announcementReads", {
    announcementId,
    clientId: reader.client._id,
    userId: reader.userId,
    readAt: Date.now(),
  });
}
