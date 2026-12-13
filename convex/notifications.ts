import { v, type Infer } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, type MutationCtx, type QueryCtx } from "./_generated/server";
import { getAccessSchema } from "./accessSchema";
import { recordAudit, withAuditOrigin } from "./audit";
import { fail } from "./lib/errors";
import { userMatchesAudience } from "./lib/notificationAudience";
import { actor } from "./lib/validators";
import { notificationAudience } from "./schema/notifications";

type NotificationAudience = Infer<typeof notificationAudience>;

export const MAX_TITLE = 120;
export const MAX_BODY = 2000;
export const MAX_AUDIENCE_USERS = 100;

export function assertText(title: string, body: string, link: string | undefined) {
  const t = title.trim();
  if (t.length === 0 || t.length > MAX_TITLE) {
    fail("INVALID_NOTIFICATION", `O título tem de ter de 1 a ${MAX_TITLE} caracteres.`);
  }
  if (body.trim().length === 0 || body.length > MAX_BODY) {
    fail("INVALID_NOTIFICATION", `O corpo tem de ter de 1 a ${MAX_BODY} caracteres.`);
  }
  if (link !== undefined) {
    // Só https ou caminho relativo ao app: nada de `javascript:`, `data:`, `\\` ou open redirect.
    let ok = false;
    if (!/\s/.test(link) && !link.includes("\\")) {
      if (/^https:\/\//i.test(link)) {
        try {
          ok = new URL(link).protocol === "https:";
        } catch {
          ok = false;
        }
      } else if (link.startsWith("/") && !link.startsWith("//")) {
        try {
          ok = new URL(link, "https://x.invalid").origin === "https://x.invalid";
        } catch {
          ok = false;
        }
      }
    }
    if (!ok)
      fail("INVALID_NOTIFICATION", "O link tem de ser https:// ou um caminho iniciado em /.");
  }
}

/** Grants do client agrupados por usuário. */
async function grantsByUser(ctx: QueryCtx, clientId: Id<"clients">) {
  const byUser = new Map<string, Doc<"grants">[]>();
  for await (const g of ctx.db
    .query("grants")
    .withIndex("by_client_user", (q) => q.eq("clientId", clientId))) {
    const list = byUser.get(g.userId) ?? [];
    list.push(g);
    byUser.set(g.userId, list);
  }
  return byUser;
}

/**
 * Valida o público de uma notificação ou novidade dentro do client (#22, #23) e devolve quantos
 * usuários com grant se encaixam agora.
 */
export async function assertAudience(
  ctx: QueryCtx,
  client: Doc<"clients">,
  audience: NotificationAudience,
): Promise<number> {
  const byUser = await grantsByUser(ctx, client._id);
  if (audience.kind === "users") {
    if (audience.userIds.length === 0 || audience.userIds.length > MAX_AUDIENCE_USERS) {
      fail("INVALID_AUDIENCE", `Informe de 1 a ${MAX_AUDIENCE_USERS} usuários.`);
    }
    const missing = audience.userIds.filter((id) => !byUser.has(id));
    if (missing.length > 0) {
      fail("USER_WITHOUT_GRANT", `Usuários sem grant neste client: ${missing.join(", ")}`);
    }
  } else if (audience.kind === "grants") {
    const permissions = audience.permissions ?? [];
    if (audience.profiles.length === 0 && permissions.length === 0) {
      fail("INVALID_AUDIENCE", "Informe ao menos um perfil ou permissão.");
    }
    const schema = await getAccessSchema(ctx, client._id);
    if (!schema) fail("NO_ACCESS_SCHEMA", "O client ainda não tem accessSchema.");
    for (const p of audience.profiles) {
      if (!schema.profiles.some((x) => x.key === p)) {
        fail("UNKNOWN_PROFILE", `Perfil "${p}" não existe.`);
      }
    }
    const schemaPermissions = schema.permissions ?? [
      ...(schema.scopes ?? []),
      ...(schema.modifiers ?? []),
    ];
    for (const p of permissions) {
      if (!schemaPermissions.some((x) => x.key === p)) {
        fail("UNKNOWN_PERMISSION", `Permissão "${p}" não existe.`);
      }
    }
  }
  return [...byUser.entries()].filter(([userId, grants]) =>
    userMatchesAudience(audience, userId, grants),
  ).length;
}

/**
 * Cria a notificação de um client para usuários que têm grant nele (#23). O app só notifica o
 * próprio client; quem chama (API ou painel) já resolveu qual é. Devolve quantos usuários
 * se encaixam no público agora.
 */
export const create = internalMutation({
  args: {
    actor,
    auditOrigin: v.optional(v.string()),
    clientId: v.id("clients"),
    title: v.string(),
    body: v.string(),
    link: v.optional(v.string()),
    audience: notificationAudience,
  },
  handler: async (ctx, args) => {
    const client = await ctx.db.get("clients", args.clientId);
    if (!client) fail("NOT_FOUND", "Client não existe.");
    if (client.disabled) fail("CLIENT_DISABLED", "Client desativado.");
    assertText(args.title, args.body, args.link);

    const audience: NotificationAudience =
      args.audience.kind === "grants"
        ? {
            kind: "grants",
            profiles: args.audience.profiles,
            permissions: args.audience.permissions ?? [],
          }
        : args.audience;
    const recipientCount = await assertAudience(ctx, client, audience);

    const notificationId = await ctx.db.insert("notifications", {
      tenantId: client.tenantId,
      clientId: client._id,
      title: args.title.trim(),
      body: args.body,
      link: args.link,
      audience,
      createdAt: Date.now(),
      createdBy: args.actor,
    });
    await recordAudit(ctx, {
      actor: args.actor,
      action: "notification.created",
      target: { type: "notification", id: notificationId },
      tenantId: client.tenantId,
      clientId: client._id,
      details: withAuditOrigin(
        { title: args.title.trim(), audience: audience.kind, recipientCount },
        args.auditOrigin,
      ),
    });
    return { notificationId, recipientCount };
  },
});

// ---------------------------------------------------------------------------
// Leitura (T15): o público é resolvido aqui, com `userMatchesAudience`.
// ---------------------------------------------------------------------------

/** Quantas notificações recentes do client entram na conta (sino e contador). */
export const READ_WINDOW = 200;
export const DEFAULT_LIST_LIMIT = 50;

export type NotificationReader = {
  client: Doc<"clients">;
  userId: Id<"users">;
  /** Grants do usuário NO client. */
  grants: Doc<"grants">[];
};

async function readIds(ctx: QueryCtx, reader: NotificationReader): Promise<Set<string>> {
  const rows = await ctx.db
    .query("notificationReads")
    .withIndex("by_user_client", (q) =>
      q.eq("userId", reader.userId).eq("clientId", reader.client._id),
    )
    .collect();
  return new Set(rows.map((r) => r.notificationId as string));
}

/** Notificações do client que são para este usuário, mais novas primeiro. */
async function visibleFor(
  ctx: QueryCtx,
  reader: NotificationReader,
): Promise<Doc<"notifications">[]> {
  const recent = await ctx.db
    .query("notifications")
    .withIndex("by_client_createdAt", (q) => q.eq("clientId", reader.client._id))
    .order("desc")
    .take(READ_WINDOW);
  return recent.filter((n) => userMatchesAudience(n.audience, reader.userId, reader.grants));
}

export async function listForUser(
  ctx: QueryCtx,
  reader: NotificationReader,
  limit = DEFAULT_LIST_LIMIT,
) {
  const [visible, read] = await Promise.all([visibleFor(ctx, reader), readIds(ctx, reader)]);
  const items = visible.slice(0, Math.min(Math.max(limit, 1), READ_WINDOW)).map((n) => ({
    _id: n._id,
    title: n.title,
    body: n.body,
    link: n.link,
    createdAt: n.createdAt,
    isRead: read.has(n._id),
  }));
  const unreadCount = visible.filter((n) => !read.has(n._id)).length;
  return { items, unreadCount };
}

export async function unreadCountFor(ctx: QueryCtx, reader: NotificationReader): Promise<number> {
  const [visible, read] = await Promise.all([visibleFor(ctx, reader), readIds(ctx, reader)]);
  return visible.filter((n) => !read.has(n._id)).length;
}

/** Marca (ou desmarca) uma notificação do client que é para o usuário. Idempotente. */
export async function setReadFor(
  ctx: MutationCtx,
  reader: NotificationReader,
  notificationId: Id<"notifications">,
  isRead: boolean,
): Promise<void> {
  const n = await ctx.db.get("notifications", notificationId);
  if (
    !n ||
    n.clientId !== reader.client._id ||
    !userMatchesAudience(n.audience, reader.userId, reader.grants)
  ) {
    fail("NOT_FOUND", "Notificação não encontrada.");
  }
  const existing = await ctx.db
    .query("notificationReads")
    .withIndex("by_user_notification", (q) =>
      q.eq("userId", reader.userId).eq("notificationId", notificationId),
    )
    .unique();
  if (isRead && !existing) {
    await ctx.db.insert("notificationReads", {
      notificationId,
      clientId: reader.client._id,
      userId: reader.userId,
      readAt: Date.now(),
    });
  } else if (!isRead && existing) {
    await ctx.db.delete("notificationReads", existing._id);
  }
}

export async function markAllReadFor(
  ctx: MutationCtx,
  reader: NotificationReader,
): Promise<number> {
  const [visible, read] = await Promise.all([visibleFor(ctx, reader), readIds(ctx, reader)]);
  const now = Date.now();
  let marked = 0;
  for (const n of visible) {
    if (read.has(n._id)) continue;
    await ctx.db.insert("notificationReads", {
      notificationId: n._id,
      clientId: reader.client._id,
      userId: reader.userId,
      readAt: now,
    });
    marked++;
  }
  return marked;
}
