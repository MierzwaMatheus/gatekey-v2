// Convites da Management API: o app convida pessoas para o próprio client usando o mesmo
// caminho do painel (convite do tenant + acesso pendente por app). Quem já tem conta no
// tenant recebe o grant direto.
import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import {
  internalAction,
  internalMutation,
  internalQuery,
  type QueryCtx,
} from "../_generated/server";
import { validateGrantSet } from "../grants";
import { normalizeEmail } from "../lib/emails";
import { fail } from "../lib/errors";
import { grantInput } from "../lib/grantInput";
import { findUserIdByEmail } from "../lib/userEmails";
import { actor } from "../lib/validators";
import { belongsToTenant } from "../tenantUsers";
import { findOpenTenantInvite, pendingAccessOf, pendingTenantInvites } from "../tenantInvites";

const MAX_PAGE = 100;

type Pending = { invite: Doc<"tenantInvites">; grants: Doc<"pendingAppAccess">["grants"] };

/** Convites abertos do tenant com acesso pendente para o client, do mais antigo ao mais novo. */
async function pendingForClient(
  ctx: QueryCtx,
  tenantId: Id<"tenants">,
  clientId: Id<"clients">,
): Promise<Pending[]> {
  const out: Pending[] = [];
  for (const invite of await pendingTenantInvites(ctx, tenantId)) {
    const row = (await pendingAccessOf(ctx, invite._id)).find((r) => r.clientId === clientId);
    if (row && row.grants.length > 0) out.push({ invite, grants: row.grants });
  }
  return out.sort(
    (a, b) =>
      a.invite._creationTime - b.invite._creationTime || a.invite._id.localeCompare(b.invite._id),
  );
}

const view = ({ invite, grants }: Pending) => ({
  id: invite._id,
  email: invite.email,
  profile: grants[0]!.profile,
  grants,
  expiresAt: invite.expiresAt,
});

/** Página de convites pendentes do client. O cursor é `<criação>:<id>` do último item. */
export const listPending = internalQuery({
  args: {
    tenantId: v.id("tenants"),
    clientId: v.id("clients"),
    paginationOpts: paginationOptsValidator,
  },
  handler: async (ctx, { tenantId, clientId, paginationOpts }) => {
    const all = await pendingForClient(ctx, tenantId, clientId);
    let start = 0;
    if (paginationOpts.cursor) {
      const [creation, id] = paginationOpts.cursor.split(":");
      const after = Number(creation);
      if (!id || !Number.isFinite(after)) fail("INVALID_CURSOR", "Cursor inválido.");
      start = all.findIndex(
        (p) =>
          p.invite._creationTime > after || (p.invite._creationTime === after && p.invite._id > id),
      );
      if (start < 0) start = all.length;
    }
    const size = Math.max(1, Math.min(paginationOpts.numItems, MAX_PAGE));
    const slice = all.slice(start, start + size);
    const isDone = start + size >= all.length;
    const last = slice.at(-1);
    return {
      page: slice.map(view),
      isDone,
      continueCursor: last ? `${last.invite._creationTime}:${last.invite._id}` : "",
    };
  },
});

/** Convite pendente do tenant que tem acesso pendente para este client (senão `null`). */
export const getPending = internalQuery({
  args: { tenantId: v.id("tenants"), clientId: v.id("clients"), id: v.string() },
  handler: async (ctx, { tenantId, clientId, id }) => {
    const inviteId = ctx.db.normalizeId("tenantInvites", id);
    if (!inviteId) return null;
    const found = (await pendingForClient(ctx, tenantId, clientId)).find(
      (p) => p.invite._id === inviteId,
    );
    return found ? view(found) : null;
  },
});

/**
 * Tira o acesso deste client do convite. Se mais ninguém tem acesso pendente nele,
 * revoga o convite inteiro; se outro app ainda tem, só remove o acesso deste client.
 */
export const removeForClient = internalMutation({
  args: {
    actor,
    auditOrigin: v.optional(v.string()),
    inviteId: v.id("tenantInvites"),
    clientId: v.id("clients"),
  },
  handler: async (ctx, { actor, auditOrigin, inviteId, clientId }) => {
    const rows = await pendingAccessOf(ctx, inviteId);
    if (!rows.some((r) => r.clientId === clientId)) fail("NOT_FOUND", "Convite não existe.");
    if (rows.every((r) => r.clientId === clientId)) {
      await ctx.runMutation(internal.tenantInvites.revoke, { actor, auditOrigin, inviteId });
      return "revoked" as const;
    }
    await ctx.runMutation(internal.tenantInvites.setPendingAccess, {
      actor,
      auditOrigin,
      inviteId,
      clientId,
      grants: [],
    });
    return "access_removed" as const;
  },
});

type Plan =
  | { kind: "user"; userId: Id<"users"> }
  | { kind: "invite"; openInviteId: Id<"tenantInvites"> | null; alreadyPending: boolean };

/** Decide o caminho (e valida o grant antes de qualquer envio de e-mail). */
export const plan = internalQuery({
  args: { tenantId: v.id("tenants"), clientId: v.id("clients"), email: v.string(), ...grantInput },
  handler: async (ctx, { tenantId, clientId, email, ...input }): Promise<Plan> => {
    const normalized = normalizeEmail(email);
    const userId = await findUserIdByEmail(ctx, normalized);
    if (userId && (await belongsToTenant(ctx, tenantId, userId))) return { kind: "user", userId };
    const client = await ctx.db.get("clients", clientId);
    if (!client || client.tenantId !== tenantId) fail("NOT_FOUND", "Client não existe.");
    await validateGrantSet(ctx, client, [input]);
    const open = await findOpenTenantInvite(ctx, tenantId, normalized);
    if (!open) return { kind: "invite", openInviteId: null, alreadyPending: false };
    const mine = (await pendingAccessOf(ctx, open._id)).some(
      (r) => r.clientId === clientId && r.grants.length > 0,
    );
    return { kind: "invite", openInviteId: open._id, alreadyPending: mine };
  },
});

export const inviteExpiry = internalQuery({
  args: { inviteId: v.id("tenantInvites") },
  handler: async (ctx, { inviteId }) => (await ctx.db.get("tenantInvites", inviteId))?.expiresAt,
});

export type InviteResult =
  | { status: "granted"; userId: Id<"users"> }
  | {
      status: "pending";
      id: Id<"tenantInvites">;
      email: string;
      profile: string;
      expiresAt: number;
      emailSent: boolean;
    };

/** `POST /invites`: concede direto a quem já é do tenant; senão convida (e-mail pelo Resend). */
export const invite = internalAction({
  args: {
    actor,
    auditOrigin: v.optional(v.string()),
    tenantId: v.id("tenants"),
    clientId: v.id("clients"),
    email: v.string(),
    name: v.optional(v.string()),
    ...grantInput,
  },
  handler: async (ctx, args): Promise<InviteResult> => {
    const { actor, auditOrigin, tenantId, clientId, email, name, ...input } = args;
    const plan = await ctx.runQuery(internal.management.invites.plan, {
      tenantId,
      clientId,
      email,
      ...input,
    });
    if (plan.kind === "user") {
      await ctx.runMutation(internal.grants.grant, {
        actor,
        auditOrigin,
        clientId,
        userId: plan.userId,
        ...input,
      });
      return { status: "granted", userId: plan.userId };
    }
    if (plan.alreadyPending) {
      fail("DUPLICATE_INVITE", "Já existe um convite pendente para este e-mail neste app.");
    }

    let inviteId = plan.openInviteId;
    let emailSent = false;
    let created = false;
    if (!inviteId) {
      // O token em claro não sai pela API: o link vai por e-mail para a pessoa convidada.
      const sent = await ctx.runAction(internal.tenantInvites.send, {
        actor,
        auditOrigin,
        tenantId,
        email,
        name,
        forProfile: { clientId, profile: input.profile, dimensions: input.dimensions },
      });
      inviteId = sent.inviteId;
      emailSent = sent.emailSent;
      created = true;
    }
    try {
      await ctx.runMutation(internal.tenantInvites.setPendingAccess, {
        actor,
        auditOrigin,
        inviteId,
        clientId,
        grants: [input],
      });
    } catch (err) {
      if (created) {
        await ctx.runMutation(internal.tenantInvites.revoke, { actor, auditOrigin, inviteId });
      }
      throw err;
    }
    const expiresAt = (await ctx.runQuery(internal.management.invites.inviteExpiry, {
      inviteId,
    }))!;
    return {
      status: "pending",
      id: inviteId,
      email: normalizeEmail(email),
      profile: input.profile,
      expiresAt,
      emailSent,
    };
  },
});
