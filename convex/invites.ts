import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import {
  internalAction,
  internalMutation,
  internalQuery,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { recordAudit } from "./audit";
import { checkGrantConflict, createGrant, grantInput, validateGrantInput } from "./grants";
import { CONFLICT_MESSAGES, findGrantConflict } from "./lib/accessSchemaRules";
import { normalizeEmail } from "./lib/emails";
import { fail } from "./lib/errors";
import { getInviteMailer } from "./lib/inviteMailer";
import { generateInviteToken, hashInviteToken } from "./lib/inviteTokens";
import { actor, type Actor } from "./lib/validators";

const HOUR_SEC = 3600;
export const INVITE_DEFAULT_TTL_SEC = 7 * 24 * HOUR_SEC;
const INVITE_MIN_TTL_SEC = HOUR_SEC;
const INVITE_MAX_TTL_SEC = 30 * 24 * HOUR_SEC;
const EXPIRE_BATCH = 100;

/** Convite sem o hash do token: é o que sai para painel, MCP e API. */
export type PublicInvite = Omit<Doc<"invites">, "tokenHash">;
function toPublic(invite: Doc<"invites">): PublicInvite {
  const copy: Partial<Doc<"invites">> = { ...invite };
  delete copy.tokenHash;
  return copy as PublicInvite;
}

export async function findUserByEmail(ctx: QueryCtx, email: string) {
  return await ctx.db
    .query("users")
    .withIndex("email", (q) => q.eq("email", email))
    .first();
}

/** Convites pendentes e no prazo de um e-mail num client. */
export async function pendingInvitesFor(
  ctx: QueryCtx,
  clientId: Id<"clients">,
  email: string,
): Promise<Doc<"invites">[]> {
  const now = Date.now();
  const all = await ctx.db
    .query("invites")
    .withIndex("by_client_email", (q) => q.eq("clientId", clientId).eq("email", email))
    .collect();
  return all.filter((i) => i.status === "pending" && i.expiresAt > now);
}

function inviteGrantInput(invite: Doc<"invites">) {
  return {
    profile: invite.profile,
    scopes: invite.scopes,
    modifiers: invite.modifiers,
    dimensions: invite.dimensions,
  };
}

/**
 * Aceita um convite pendente para um usuário cujo e-mail já foi conferido.
 * Revalida tudo (o schema ou os grants podem ter mudado desde o convite).
 */
export async function acceptInvite(
  ctx: MutationCtx,
  invite: Doc<"invites">,
  userId: Id<"users">,
  by: Actor,
): Promise<Id<"grants">> {
  const client = await ctx.db.get("clients", invite.clientId);
  if (!client) fail("NOT_FOUND", "Client não existe.");
  const grantId = await createGrant(ctx, {
    actor: by,
    client,
    userId,
    input: inviteGrantInput(invite),
    source: "invite",
  });
  await ctx.db.patch("invites", invite._id, {
    status: "accepted",
    acceptedBy: userId,
    acceptedAt: Date.now(),
  });
  await recordAudit(ctx, {
    actor: by,
    action: "invite.accepted",
    target: { type: "invite", id: invite._id },
    tenantId: invite.tenantId,
    clientId: invite.clientId,
    details: { userId, grantId, email: invite.email },
  });
  return grantId;
}

/** Grava o convite. Recebe só o hash do token (gerado na action `send`). */
export const create = internalMutation({
  args: {
    actor,
    clientId: v.id("clients"),
    email: v.string(),
    ...grantInput,
    tokenHash: v.string(),
    expiresInSec: v.optional(v.number()),
    invitedBy: v.optional(v.id("users")),
  },
  handler: async (ctx, args) => {
    const client = await ctx.db.get("clients", args.clientId);
    if (!client) fail("NOT_FOUND", "Client não existe.");
    if (client.disabled) fail("CLIENT_DISABLED", "Client desativado.");
    const tenant = await ctx.db.get("tenants", client.tenantId);
    if (!tenant) fail("NOT_FOUND", "Tenant não existe.");

    const email = normalizeEmail(args.email);
    const ttl = args.expiresInSec ?? INVITE_DEFAULT_TTL_SEC;
    if (!Number.isInteger(ttl) || ttl < INVITE_MIN_TTL_SEC || ttl > INVITE_MAX_TTL_SEC) {
      fail("INVALID_EXPIRATION", "Validade do convite: de 1 hora a 30 dias.");
    }

    const { grant, schema } = await validateGrantInput(ctx, client, args);

    const pending = await pendingInvitesFor(ctx, client._id, email);
    if (findGrantConflict(schema.profiles, grant, pending) === "DUPLICATE_GRANT") {
      fail("DUPLICATE_INVITE", "Já existe um convite pendente igual para este e-mail.");
    }

    // Conta já existente: o que não vai caber no aceite é recusado já aqui.
    const user = await findUserByEmail(ctx, email);
    if (user) {
      const conflict = await checkGrantConflict(ctx, schema, user._id, grant);
      if (conflict) fail(conflict, CONFLICT_MESSAGES[conflict]);
    }

    const expiresAt = Date.now() + ttl * 1000;
    const inviteId = await ctx.db.insert("invites", {
      tenantId: client.tenantId,
      clientId: client._id,
      email,
      ...grant,
      tokenHash: args.tokenHash,
      status: "pending",
      expiresAt,
      invitedBy: args.invitedBy,
    });
    await recordAudit(ctx, {
      actor: args.actor,
      action: "invite.created",
      target: { type: "invite", id: inviteId },
      tenantId: client.tenantId,
      clientId: client._id,
      details: { email, ...grant, expiresAt, existingUser: user?._id ?? null },
    });
    return {
      inviteId,
      email,
      expiresAt,
      profile: grant.profile,
      tenant: { slug: tenant.slug, name: tenant.name },
      client: { clientId: client.clientId, name: client.name },
    };
  },
});

/**
 * Cria o convite e manda o e-mail pelo mailer configurado. Devolve o token em claro
 * para quem chamou poder mostrar o link (o banco só tem o hash).
 */
export const send = internalAction({
  args: {
    actor,
    clientId: v.id("clients"),
    email: v.string(),
    ...grantInput,
    expiresInSec: v.optional(v.number()),
    invitedBy: v.optional(v.id("users")),
  },
  handler: async (
    ctx,
    args,
  ): Promise<{ inviteId: Id<"invites">; token: string; emailSent: boolean }> => {
    const token = generateInviteToken();
    const tokenHash = await hashInviteToken(token);
    const created = await ctx.runMutation(internal.invites.create, { ...args, tokenHash });
    let emailSent = true;
    try {
      await getInviteMailer().send({
        to: created.email,
        token,
        inviteId: created.inviteId,
        tenant: created.tenant,
        client: created.client,
        profile: created.profile,
        expiresAt: created.expiresAt,
      });
    } catch {
      // O convite continua valendo; o link pode ser reenviado ou copiado no painel.
      emailSent = false;
    }
    return { inviteId: created.inviteId, token, emailSent };
  },
});

/** Aceite pelo link: o e-mail da conta tem de ser o do convite. */
export const accept = internalMutation({
  args: { token: v.string(), userId: v.id("users") },
  handler: async (ctx, { token, userId }) => {
    const tokenHash = await hashInviteToken(token);
    const invite = await ctx.db
      .query("invites")
      .withIndex("by_tokenHash", (q) => q.eq("tokenHash", tokenHash))
      .unique();
    if (!invite) fail("INVITE_NOT_FOUND", "Convite não existe.");
    if (invite.status !== "pending") fail("INVITE_NOT_PENDING", "Convite já usado ou revogado.");
    if (invite.expiresAt <= Date.now()) fail("INVITE_EXPIRED", "Convite vencido.");

    const user = await ctx.db.get("users", userId);
    if (!user) fail("NOT_FOUND", "Usuário não existe.");
    const userEmail = user.email ? user.email.trim().toLowerCase() : undefined;
    if (userEmail !== invite.email) {
      fail("INVITE_EMAIL_MISMATCH", "Este convite é para outro e-mail.");
    }
    const grantId = await acceptInvite(ctx, invite, userId, { type: "user", userId });
    return { inviteId: invite._id, grantId };
  },
});

export const revoke = internalMutation({
  args: { actor, inviteId: v.id("invites") },
  handler: async (ctx, { actor, inviteId }) => {
    const invite = await ctx.db.get("invites", inviteId);
    if (!invite) fail("NOT_FOUND", "Convite não existe.");
    if (invite.status !== "pending") fail("INVITE_NOT_PENDING", "Convite já usado ou revogado.");
    await ctx.db.patch("invites", inviteId, { status: "revoked" });
    await recordAudit(ctx, {
      actor,
      action: "invite.revoked",
      target: { type: "invite", id: inviteId },
      tenantId: invite.tenantId,
      clientId: invite.clientId,
      details: { email: invite.email, profile: invite.profile },
    });
  },
});

/** Convites pendentes e no prazo do client, mais antigos a vencer primeiro. */
export const listPendingByClient = internalQuery({
  args: { clientId: v.id("clients"), paginationOpts: paginationOptsValidator },
  handler: async (ctx, { clientId, paginationOpts }) => {
    const now = Date.now();
    const result = await ctx.db
      .query("invites")
      .withIndex("by_client_status_expiresAt", (q) =>
        q.eq("clientId", clientId).eq("status", "pending").gt("expiresAt", now),
      )
      .paginate(paginationOpts);
    return { ...result, page: result.page.map(toPublic) };
  },
});

/** Varredura (cron): marca como vencidos os pendentes fora do prazo, em lotes. */
export const expireOverdue = internalMutation({
  args: {},
  handler: async (ctx) => {
    const overdue = await ctx.db
      .query("invites")
      .withIndex("by_status_expiresAt", (q) =>
        q.eq("status", "pending").lte("expiresAt", Date.now()),
      )
      .take(EXPIRE_BATCH);
    for (const invite of overdue) {
      await ctx.db.patch("invites", invite._id, { status: "expired" });
      await recordAudit(ctx, {
        actor: { type: "system" },
        action: "invite.expired",
        target: { type: "invite", id: invite._id },
        tenantId: invite.tenantId,
        clientId: invite.clientId,
        details: { email: invite.email },
      });
    }
    if (overdue.length === EXPIRE_BATCH) {
      await ctx.scheduler.runAfter(0, internal.invites.expireOverdue, {});
    }
    return overdue.length;
  },
});
