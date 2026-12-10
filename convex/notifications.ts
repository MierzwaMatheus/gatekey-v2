import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, type QueryCtx } from "./_generated/server";
import { getAccessSchema } from "./accessSchema";
import { recordAudit } from "./audit";
import { fail } from "./lib/errors";
import { userMatchesAudience } from "./lib/notificationAudience";
import { actor } from "./lib/validators";
import { notificationAudience } from "./schema/notifications";

export const MAX_TITLE = 120;
export const MAX_BODY = 2000;
export const MAX_AUDIENCE_USERS = 100;

function assertText(title: string, body: string, link: string | undefined) {
  const t = title.trim();
  if (t.length === 0 || t.length > MAX_TITLE) {
    fail("INVALID_NOTIFICATION", `O título tem de ter de 1 a ${MAX_TITLE} caracteres.`);
  }
  if (body.trim().length === 0 || body.length > MAX_BODY) {
    fail("INVALID_NOTIFICATION", `O corpo tem de ter de 1 a ${MAX_BODY} caracteres.`);
  }
  if (link !== undefined) {
    // Só https ou caminho relativo ao app: nada de `javascript:` ou `data:`.
    const ok = /^https:\/\/\S+$/i.test(link) || /^\/(?!\/)\S*$/.test(link);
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
 * Cria a notificação de um client para usuários que têm grant nele (#23). O app só notifica o
 * próprio client; quem chama (API ou painel) já resolveu qual é. Devolve quantos usuários
 * se encaixam no público agora.
 */
export const create = internalMutation({
  args: {
    actor,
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

    const byUser = await grantsByUser(ctx, client._id);
    const audience = args.audience;

    if (audience.kind === "users") {
      if (audience.userIds.length === 0 || audience.userIds.length > MAX_AUDIENCE_USERS) {
        fail("INVALID_AUDIENCE", `Informe de 1 a ${MAX_AUDIENCE_USERS} usuários.`);
      }
      const missing = audience.userIds.filter((id) => !byUser.has(id));
      if (missing.length > 0) {
        fail("USER_WITHOUT_GRANT", `Usuários sem grant neste client: ${missing.join(", ")}`);
      }
    } else if (audience.kind === "grants") {
      if (audience.profiles.length === 0 && audience.scopes.length === 0) {
        fail("INVALID_AUDIENCE", "Informe ao menos um perfil ou escopo.");
      }
      const schema = await getAccessSchema(ctx, client._id);
      if (!schema) fail("NO_ACCESS_SCHEMA", "O client ainda não tem accessSchema.");
      for (const p of audience.profiles) {
        if (!schema.profiles.some((x) => x.key === p)) {
          fail("UNKNOWN_PROFILE", `Perfil "${p}" não existe.`);
        }
      }
      for (const s of audience.scopes) {
        if (!schema.scopes.some((x) => x.key === s)) {
          fail("UNKNOWN_SCOPE", `Escopo "${s}" não existe.`);
        }
      }
    }

    const recipientCount = [...byUser.entries()].filter(([userId, grants]) =>
      userMatchesAudience(audience, userId, grants),
    ).length;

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
      details: { title: args.title.trim(), audience: audience.kind, recipientCount },
    });
    return { notificationId, recipientCount };
  },
});
