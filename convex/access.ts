import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, internalQuery, type MutationCtx } from "./_generated/server";
import { getAccessSchema } from "./accessSchema";
import { recordAudit, withAuditOrigin } from "./audit";
import { getClientAccess } from "./clientAccess";
import { acceptOpenTenantInvites } from "./tenantInvites";
import { checkGrantConflict, createGrant, validateGrantInput } from "./grants";
import { grantInput } from "./lib/grantInput";
import { acceptInvite, inviteGrantInput, pendingInvitesFor } from "./invites";
import { fail } from "./lib/errors";
import { getNormalizedVerifiedEmails, getPrimaryEmail } from "./lib/userEmails";
import { actor, type Actor } from "./lib/validators";
import { revokeUserClientRefreshTokens } from "./oidc/store";

export type DeniedReason =
  "CLIENT_DISABLED" | "NOT_INVITED" | "REJECTED" | "REVOKED" | "NO_ACCESS_SCHEMA";

export type AccessResult =
  | { status: "allowed"; grants: Doc<"grants">[]; gv: number }
  | { status: "pending" }
  | { status: "denied"; reason: DeniedReason };

async function listGrants(ctx: MutationCtx, userId: Id<"users">, clientId: Id<"clients">) {
  return await ctx.db
    .query("grants")
    .withIndex("by_user_client", (q) => q.eq("userId", userId).eq("clientId", clientId))
    .collect();
}

async function allowed(
  ctx: MutationCtx,
  userId: Id<"users">,
  clientId: Id<"clients">,
): Promise<AccessResult | null> {
  const grants = await listGrants(ctx, userId, clientId);
  if (grants.length === 0) return null;
  const version = await ctx.db
    .query("grantVersions")
    .withIndex("by_user_client", (q) => q.eq("userId", userId).eq("clientId", clientId))
    .unique();
  return { status: "allowed", grants, gv: version?.gv ?? 0 };
}

/**
 * Converte em grant os convites pendentes do e-mail do usuário. Convite que não cabe
 * mais (schema mudou, conflito com grant) fica pendente para o admin resolver.
 * Vale qualquer e-mail verificado da conta.
 */
async function acceptPendingInvites(
  ctx: MutationCtx,
  client: Doc<"clients">,
  userId: Id<"users">,
  by: Actor,
) {
  for (const email of await getNormalizedVerifiedEmails(ctx, userId)) {
    for (const invite of await pendingInvitesFor(ctx, client._id, email)) {
      try {
        // Só leitura: pode falhar sem deixar escrita pela metade.
        const { grant, schema } = await validateGrantInput(ctx, client, inviteGrantInput(invite));
        if (await checkGrantConflict(ctx, schema, userId, grant)) continue;
      } catch {
        continue;
      }
      await acceptInvite(ctx, invite, userId, by);
    }
  }
}

/**
 * Decide se o usuário entra no client e aplica o `signupMode` no primeiro acesso (#6):
 * - tem grant → permitido;
 * - tem convite pendente para o e-mail → o convite vira grant → permitido;
 * - já foi aprovado antes e perdeu os grants → negado (REVOKED);
 * - recusado → negado; pendente → pendente;
 * - `invite` → negado; `open` com defaultProfile → ganha o perfil; `open` sem → pendente.
 */
export async function resolveUserClientAccess(
  ctx: MutationCtx,
  userId: Id<"users">,
  clientId: Id<"clients">,
): Promise<AccessResult> {
  const client = await ctx.db.get("clients", clientId);
  if (!client) fail("NOT_FOUND", "Client não existe.");
  if (!(await ctx.db.get("users", userId))) fail("NOT_FOUND", "Usuário não existe.");
  if (client.disabled) return { status: "denied", reason: "CLIENT_DISABLED" };
  const by: Actor = { type: "user", userId };

  const current = await allowed(ctx, userId, clientId);
  if (current) return current;

  await acceptPendingInvites(ctx, client, userId, by);
  await acceptOpenTenantInvites(ctx, client.tenantId, userId, by);
  const invited = await allowed(ctx, userId, clientId);
  if (invited) return invited;

  const row = await getClientAccess(ctx, userId, clientId);
  if (row?.status === "approved") {
    await revokeUserClientRefreshTokens(ctx, {
      userId,
      tenantId: client.tenantId,
      clientId,
      reason: "access_revoked",
    });
    return { status: "denied", reason: "REVOKED" };
  }
  if (row?.status === "rejected") return { status: "denied", reason: "REJECTED" };
  if (row?.status === "pending") return { status: "pending" };

  if (client.signupMode === "invite") return { status: "denied", reason: "NOT_INVITED" };
  if (!(await getAccessSchema(ctx, clientId))) {
    return { status: "denied", reason: "NO_ACCESS_SCHEMA" };
  }

  if (client.defaultProfile !== undefined) {
    await createGrant(ctx, {
      actor: by,
      client,
      userId,
      input: { profile: client.defaultProfile },
      source: "signup_open",
    });
    return (await allowed(ctx, userId, clientId))!;
  }

  const accessId = await ctx.db.insert("clientAccess", {
    tenantId: client.tenantId,
    clientId,
    userId,
    status: "pending",
    requestedAt: Date.now(),
  });
  await recordAudit(ctx, {
    actor: by,
    action: "access.requested",
    target: { type: "clientAccess", id: accessId },
    tenantId: client.tenantId,
    clientId,
    details: { userId },
  });
  return { status: "pending" };
}

export const resolveAccess = internalMutation({
  args: { userId: v.id("users"), clientId: v.id("clients") },
  handler: async (ctx, { userId, clientId }): Promise<AccessResult> =>
    await resolveUserClientAccess(ctx, userId, clientId),
});

async function loadRequest(ctx: MutationCtx, accessId: Id<"clientAccess">) {
  const row = await ctx.db.get("clientAccess", accessId);
  if (!row) fail("NOT_FOUND", "Solicitação de acesso não existe.");
  const client = await ctx.db.get("clients", row.clientId);
  if (!client) fail("NOT_FOUND", "Client não existe.");
  return { row, client };
}

/** Aprova um acesso pendente (ou recusado antes) concedendo o grant escolhido pelo admin. */
export const approve = internalMutation({
  args: {
    actor,
    auditOrigin: v.optional(v.string()),
    accessId: v.id("clientAccess"),
    ...grantInput,
  },
  handler: async (ctx, { actor, auditOrigin, accessId, ...input }) => {
    const { row, client } = await loadRequest(ctx, accessId);
    if (row.status === "approved") {
      fail("ACCESS_ALREADY_APPROVED", "Acesso já aprovado: conceda grants pelo caminho normal.");
    }
    const grantId = await createGrant(ctx, {
      actor,
      auditOrigin,
      client,
      userId: row.userId,
      input,
      source: "approval",
    });
    await recordAudit(ctx, {
      actor,
      action: "access.approved",
      target: { type: "clientAccess", id: accessId },
      tenantId: row.tenantId,
      clientId: row.clientId,
      details: withAuditOrigin({ userId: row.userId, grantId, previous: row.status }, auditOrigin),
    });
    return grantId;
  },
});

export const reject = internalMutation({
  args: {
    actor,
    auditOrigin: v.optional(v.string()),
    accessId: v.id("clientAccess"),
    reason: v.optional(v.string()),
  },
  handler: async (ctx, { actor, auditOrigin, accessId, reason }) => {
    const { row } = await loadRequest(ctx, accessId);
    if (row.status !== "pending") fail("ACCESS_NOT_PENDING", "Solicitação não está pendente.");
    await ctx.db.patch("clientAccess", accessId, {
      status: "rejected",
      decidedAt: Date.now(),
      decidedBy: actor,
      reason,
    });
    await recordAudit(ctx, {
      actor,
      action: "access.rejected",
      target: { type: "clientAccess", id: accessId },
      tenantId: row.tenantId,
      clientId: row.clientId,
      details: withAuditOrigin({ userId: row.userId, reason }, auditOrigin),
    });
  },
});

/** Acessos pendentes de aprovação no client, com o e-mail principal do usuário. */
export const listPendingByClient = internalQuery({
  args: { clientId: v.id("clients"), paginationOpts: paginationOptsValidator },
  handler: async (ctx, { clientId, paginationOpts }) => {
    const result = await ctx.db
      .query("clientAccess")
      .withIndex("by_client_status", (q) => q.eq("clientId", clientId).eq("status", "pending"))
      .paginate(paginationOpts);
    const page = await Promise.all(
      result.page.map(async (row) => {
        return { ...row, user: { email: await getPrimaryEmail(ctx, row.userId) } };
      }),
    );
    return { ...result, page };
  },
});
