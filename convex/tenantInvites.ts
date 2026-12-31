// Convite para o tenant (#26). O admin convida pelo e-mail, a pessoa aparece como
// convidada na tela de usuários, os acessos dela em cada app ficam guardados já
// validados e, no aceite (pelo link ou ao entrar num app do tenant), viram grants
// de uma vez.
import { v, type Infer } from "convex/values";
import { components, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import {
  internalAction,
  internalMutation,
  internalQuery,
  mutation,
  query,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { getAccessSchema } from "./accessSchema";
import { recordAudit, withAuditOrigin } from "./audit";
import { requireVerifiedUser } from "./admin/auth";
import { setUserClientGrants, validateGrantSet, type GrantInput } from "./grants";
import { deletePendingAccess, insertPendingAccess, replacePendingGrants } from "./lib/accessStore";
import { normalizeEmail } from "./lib/emails";
import { fail } from "./lib/errors";
import { isGoogleAllowed } from "./lib/googleLogin";
import { grantInput, grantPermissions } from "./lib/grantInput";
import { expandInviteText } from "./lib/inviteText";
import { generateInviteToken, hashInviteToken } from "./lib/inviteTokens";
import { getNormalizedVerifiedEmails, getPrimaryEmail } from "./lib/userEmails";
import { getEffectivePrefs } from "./userPrefs";
import { inviteEmail } from "./emails/templates";
import { actor, type Actor } from "./lib/validators";
import { INVITE_DEFAULT_TTL_SEC } from "./invites";
import { dimensionValue } from "./schema/access";

const HOUR_SEC = 3600;
const MIN_TTL_SEC = HOUR_SEC;
const MAX_TTL_SEC = 30 * 24 * HOUR_SEC;

const env = process.env;
const SITE_URL = env.SITE_URL ?? "http://localhost:5173";
const SENDER_NAME = env.SENDER_NAME ?? "GateKey";
const SENDER_EMAIL = env.SENDER_EMAIL ?? "auth@mmlo.app";
const RESEND_API_KEY = env.RESEND_API_KEY ?? "re_dev_placeholder";

export type PublicTenantInvite = Omit<Doc<"tenantInvites">, "tokenHash">;

export function toPublicTenantInvite(i: Doc<"tenantInvites">): PublicTenantInvite {
  const rest: Partial<Doc<"tenantInvites">> = { ...i };
  delete rest.tokenHash;
  return rest as PublicTenantInvite;
}

export const isOpenTenantInvite = (i: Doc<"tenantInvites">) =>
  i.status === "pending" && i.expiresAt > Date.now();

export async function pendingTenantInvites(ctx: QueryCtx, tenantId: Id<"tenants">) {
  const rows = await ctx.db
    .query("tenantInvites")
    .withIndex("by_tenant_status", (q) => q.eq("tenantId", tenantId).eq("status", "pending"))
    .take(1000);
  return rows.filter(isOpenTenantInvite);
}

/** Convite aberto deste e-mail no tenant, por índice (`email` já normalizado). */
export async function findOpenTenantInvite(
  ctx: QueryCtx,
  tenantId: Id<"tenants">,
  email: string,
): Promise<Doc<"tenantInvites"> | null> {
  for await (const invite of ctx.db
    .query("tenantInvites")
    .withIndex("by_email_status", (q) => q.eq("email", email).eq("status", "pending"))) {
    if (invite.tenantId === tenantId && isOpenTenantInvite(invite)) return invite;
  }
  return null;
}

export async function pendingAccessOf(ctx: QueryCtx, inviteId: Id<"tenantInvites">) {
  return await ctx.db
    .query("pendingAppAccess")
    .withIndex("by_invite_client", (q) => q.eq("inviteId", inviteId))
    .collect();
}

/** Acesso que motivou o convite; o perfil pode ter texto próprio, com o nome das entidades. */
const forProfile = v.object({
  clientId: v.id("clients"),
  profile: v.string(),
  dimensions: v.optional(v.array(dimensionValue)),
});

/** Texto próprio do perfil para este acesso, já com os nomes; sem ele, vale o texto padrão. */
async function invitePresentationFor(
  ctx: QueryCtx,
  tenantId: Id<"tenants">,
  access: Infer<typeof forProfile>,
): Promise<Doc<"tenantInvites">["presentation"]> {
  const schema = await getAccessSchema(ctx, access.clientId);
  if (schema?.tenantId !== tenantId) return undefined;
  const text = schema.profiles.find((p) => p.key === access.profile)?.invite;
  if (!text) return undefined;
  const names = new Map<string, string[]>();
  for (const { dimension, entityId } of access.dimensions ?? []) {
    const entity = await ctx.db.get("entities", entityId);
    if (entity?.tenantId !== tenantId) continue;
    names.set(dimension, [...(names.get(dimension) ?? []), entity.name]);
  }
  const sender = expandInviteText(text.sender, names);
  const purpose = expandInviteText(text.purpose, names);
  return sender === null || purpose === null ? undefined : { sender, purpose };
}

/** Grava o convite (o token em claro só existe na action `send`). */
export const create = internalMutation({
  args: {
    actor,
    auditOrigin: v.optional(v.string()),
    tenantId: v.id("tenants"),
    email: v.string(),
    name: v.optional(v.string()),
    tokenHash: v.string(),
    expiresInSec: v.optional(v.number()),
    invitedBy: v.optional(v.id("users")),
    forProfile: v.optional(forProfile),
  },
  handler: async (ctx, args) => {
    const tenant = await ctx.db.get("tenants", args.tenantId);
    if (!tenant) fail("NOT_FOUND", "Tenant não existe.");
    const email = normalizeEmail(args.email);
    if (!email.includes("@")) fail("INVALID_EMAIL", "E-mail inválido.");
    const ttl = args.expiresInSec ?? INVITE_DEFAULT_TTL_SEC;
    if (!Number.isInteger(ttl) || ttl < MIN_TTL_SEC || ttl > MAX_TTL_SEC) {
      fail("INVALID_EXPIRATION", "Validade do convite: de 1 hora a 30 dias.");
    }
    const open = await findOpenTenantInvite(ctx, args.tenantId, email);
    if (open) fail("DUPLICATE_INVITE", "Já existe um convite pendente para este e-mail.");

    const presentation = args.forProfile
      ? await invitePresentationFor(ctx, args.tenantId, args.forProfile)
      : undefined;

    const expiresAt = Date.now() + ttl * 1000;
    const inviteId = await ctx.db.insert("tenantInvites", {
      tenantId: args.tenantId,
      email,
      name: args.name?.trim() || undefined,
      tokenHash: args.tokenHash,
      status: "pending",
      expiresAt,
      invitedBy: args.invitedBy,
      presentation,
    });
    await recordAudit(ctx, {
      actor: args.actor,
      action: "tenant_invite.created",
      target: { type: "tenantInvite", id: inviteId },
      tenantId: args.tenantId,
      details: withAuditOrigin({ email, expiresAt }, args.auditOrigin),
    });
    const inviterId =
      args.invitedBy ?? (args.actor.type === "user" ? args.actor.userId : undefined);
    const inviter = inviterId
      ? {
          name: (await getEffectivePrefs(ctx, inviterId, null)).name?.trim() || null,
          email: await getPrimaryEmail(ctx, inviterId),
        }
      : { name: null, email: null };
    return {
      inviteId,
      email,
      expiresAt,
      inviter,
      presentation,
      tenant: { slug: tenant.slug, name: tenant.branding?.displayName ?? tenant.name },
    };
  },
});

/** Cria o convite e manda o e-mail (Resend). Devolve o token para o painel mostrar o link. */
export const send = internalAction({
  args: {
    actor,
    auditOrigin: v.optional(v.string()),
    tenantId: v.id("tenants"),
    email: v.string(),
    name: v.optional(v.string()),
    expiresInSec: v.optional(v.number()),
    invitedBy: v.optional(v.id("users")),
    forProfile: v.optional(forProfile),
  },
  handler: async (
    ctx,
    args,
  ): Promise<{
    inviteId: Id<"tenantInvites">;
    token: string;
    link: string;
    emailSent: boolean;
  }> => {
    const token = generateInviteToken();
    const tokenHash = await hashInviteToken(token);
    const created = await ctx.runMutation(internal.tenantInvites.create, { ...args, tokenHash });
    const link = `${SITE_URL}/convite?token=${encodeURIComponent(token)}`;
    let emailSent = true;
    try {
      const mail = inviteEmail({
        tenantName: created.tenant.name,
        inviterName: created.inviter.name,
        inviterEmail: created.inviter.email,
        inviteeEmail: created.email,
        link,
        expiresAt: created.expiresAt,
        presentation: created.presentation,
      });
      await ctx.runMutation(components.resend.lib.sendEmail, {
        options: {
          apiKey: RESEND_API_KEY,
          testMode: false,
          initialBackoffMs: 30000,
          retryAttempts: 5,
        },
        from: `${SENDER_NAME} <${SENDER_EMAIL}>`,
        to: [created.email],
        subject: mail.subject,
        html: mail.html,
        text: mail.text,
      });
    } catch {
      // O convite continua valendo; o painel mostra o link para copiar.
      emailSent = false;
    }
    return { inviteId: created.inviteId, token, link, emailSent };
  },
});

/** Define os acessos do convidado num app (lista vazia = nenhum acesso nesse app). */
/**
 * Grava os acessos guardados de um convidado num app (substitui os que havia).
 * Lista vazia apaga. Caminho único para o painel de convidados e o acesso em lote.
 */
export async function setInvitePendingGrants(
  ctx: MutationCtx,
  {
    actor,
    auditOrigin,
    inviteId,
    clientId,
    grants,
    batchId,
  }: {
    actor: Actor;
    auditOrigin?: string;
    inviteId: Id<"tenantInvites">;
    clientId: Id<"clients">;
    grants: GrantInput[];
    batchId?: string;
  },
) {
  const invite = await ctx.db.get("tenantInvites", inviteId);
  if (!invite || !isOpenTenantInvite(invite))
    fail("INVITE_NOT_PENDING", "Convite já usado, revogado ou vencido.");
  const client = await ctx.db.get("clients", clientId);
  if (!client || client.tenantId !== invite.tenantId)
    fail("NOT_FOUND", "App não existe neste tenant.");
  const normalized = await validateGrantSet(ctx, client, grants);
  const row = await ctx.db
    .query("pendingAppAccess")
    .withIndex("by_invite_client", (q) => q.eq("inviteId", inviteId).eq("clientId", clientId))
    .unique();
  if (normalized.length === 0) {
    if (row) await deletePendingAccess(ctx, row._id);
  } else if (row) {
    await replacePendingGrants(ctx, row, normalized);
  } else {
    await insertPendingAccess(ctx, {
      tenantId: invite.tenantId,
      inviteId,
      clientId,
      grants: normalized,
    });
  }
  await recordAudit(ctx, {
    actor,
    action: "tenant_invite.access_set",
    target: { type: "tenantInvite", id: inviteId },
    tenantId: invite.tenantId,
    clientId,
    details: withAuditOrigin(
      { email: invite.email, grants: normalized, ...(batchId ? { source: "bulk", batchId } : {}) },
      auditOrigin,
    ),
  });
}

export const setPendingAccess = internalMutation({
  args: {
    actor,
    auditOrigin: v.optional(v.string()),
    inviteId: v.id("tenantInvites"),
    clientId: v.id("clients"),
    grants: v.array(v.object(grantInput)),
  },
  handler: async (ctx, args) => {
    await setInvitePendingGrants(ctx, args);
  },
});

export const revoke = internalMutation({
  args: { actor, auditOrigin: v.optional(v.string()), inviteId: v.id("tenantInvites") },
  handler: async (ctx, { actor, auditOrigin, inviteId }) => {
    const invite = await ctx.db.get("tenantInvites", inviteId);
    if (!invite) fail("NOT_FOUND", "Convite não existe.");
    if (invite.status !== "pending") fail("INVITE_NOT_PENDING", "Convite já usado ou revogado.");
    await ctx.db.patch("tenantInvites", inviteId, { status: "revoked" });
    for (const row of await pendingAccessOf(ctx, inviteId)) {
      await deletePendingAccess(ctx, row._id);
    }
    await recordAudit(ctx, {
      actor,
      action: "tenant_invite.revoked",
      target: { type: "tenantInvite", id: inviteId },
      tenantId: invite.tenantId,
      details: withAuditOrigin({ email: invite.email }, auditOrigin),
    });
  },
});

/** Quem ainda não tem nome fica com o que o gestor escreveu no convite. */
async function nameFromInvite(ctx: MutationCtx, invite: Doc<"tenantInvites">, userId: Id<"users">) {
  const name = invite.name?.trim();
  if (!name) return;
  const row = await ctx.db
    .query("userProfiles")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .unique();
  const metadata = (row?.metadata ?? {}) as Record<string, unknown>;
  if (metadata.name) return;
  const next = { metadata: { ...metadata, name }, updatedAt: Date.now() };
  if (row) await ctx.db.patch("userProfiles", row._id, next);
  else await ctx.db.insert("userProfiles", { userId, ...next });
}

/**
 * Aplica o convite à conta: vira membro do tenant e recebe os acessos guardados.
 * Num app em que já tinha acesso, soma; se a soma conflitar, vale o que o admin configurou.
 */
export async function acceptTenantInvite(
  ctx: MutationCtx,
  invite: Doc<"tenantInvites">,
  userId: Id<"users">,
  by: Actor,
) {
  const member = await ctx.db
    .query("tenantMembers")
    .withIndex("by_tenant_user", (q) => q.eq("tenantId", invite.tenantId).eq("userId", userId))
    .unique();
  if (!member) {
    await ctx.db.insert("tenantMembers", { tenantId: invite.tenantId, userId, role: "member" });
  }
  await nameFromInvite(ctx, invite, userId);
  for (const row of await pendingAccessOf(ctx, invite._id)) {
    const client = await ctx.db.get("clients", row.clientId);
    if (!client) continue;
    const existing = await ctx.db
      .query("grants")
      .withIndex("by_user_client", (q) => q.eq("userId", userId).eq("clientId", client._id))
      .collect();
    const current = existing.map((g) => ({
      profile: g.profile,
      permissions: grantPermissions(g),
      dimensions: g.dimensions,
    }));
    const pendingGrants = row.grants.map((g) => ({
      profile: g.profile,
      permissions: grantPermissions(g),
      dimensions: g.dimensions,
    }));
    let next = [...current, ...pendingGrants];
    try {
      await validateGrantSet(ctx, client, next);
    } catch {
      next = pendingGrants;
    }
    try {
      await setUserClientGrants(ctx, { actor: by, clientId: client._id, userId, grants: next });
    } catch {
      // O app mudou o JSON depois do convite e o acesso não cabe mais: fica sem, o admin ajusta.
    }
    await deletePendingAccess(ctx, row._id);
  }
  await ctx.db.patch("tenantInvites", invite._id, {
    status: "accepted",
    acceptedBy: userId,
    acceptedAt: Date.now(),
  });
  await recordAudit(ctx, {
    actor: by,
    action: "tenant_invite.accepted",
    target: { type: "tenantInvite", id: invite._id },
    tenantId: invite.tenantId,
    details: { userId, email: invite.email },
  });
}

/** Aceita convites abertos do tenant para os e-mails verificados da conta (login num app). */
export async function acceptOpenTenantInvites(
  ctx: MutationCtx,
  tenantId: Id<"tenants">,
  userId: Id<"users">,
  by: Actor,
) {
  for (const email of await getNormalizedVerifiedEmails(ctx, userId)) {
    const rows = await ctx.db
      .query("tenantInvites")
      .withIndex("by_email_status", (q) => q.eq("email", email).eq("status", "pending"))
      .collect();
    for (const invite of rows) {
      if (invite.tenantId === tenantId && isOpenTenantInvite(invite)) {
        await acceptTenantInvite(ctx, invite, userId, by);
      }
    }
  }
}

async function inviteByToken(ctx: QueryCtx, token: string) {
  const tokenHash = await hashInviteToken(token);
  return await ctx.db
    .query("tenantInvites")
    .withIndex("by_tokenHash", (q) => q.eq("tokenHash", tokenHash))
    .unique();
}

/** Página /convite: mostra de quem é o convite, sem expor nada além disso. */
export const getByToken = query({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    const invite = await inviteByToken(ctx, token);
    if (!invite) return null;
    const tenant = await ctx.db.get("tenants", invite.tenantId);
    // Apps do convite que aceitam Google: só eles ganham o botão na página (#28).
    const googleApps: string[] = [];
    if (tenant) {
      for (const row of await pendingAccessOf(ctx, invite._id)) {
        const client = await ctx.db.get("clients", row.clientId);
        if (client && !client.disabled && isGoogleAllowed(client, tenant)) {
          googleApps.push(client.name);
        }
      }
    }
    return {
      email: invite.email,
      googleApps,
      tenantName: tenant?.branding?.displayName ?? tenant?.name ?? "",
      tenantSlug: tenant?.slug ?? "",
      presentation: invite.presentation ?? null,
      status: isOpenTenantInvite(invite)
        ? ("pending" as const)
        : invite.status === "pending"
          ? ("expired" as const)
          : invite.status,
    };
  },
});

/** Aceite pelo link, com a conta logada. O e-mail verificado da conta tem de ser o do convite. */
export const accept = mutation({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    const userId = await requireVerifiedUser(ctx);
    const invite = await inviteByToken(ctx, token);
    if (!invite) fail("INVITE_NOT_FOUND", "Convite não existe.");
    if (invite.status !== "pending") fail("INVITE_NOT_PENDING", "Convite já usado ou revogado.");
    if (invite.expiresAt <= Date.now()) fail("INVITE_EXPIRED", "Convite vencido.");
    const emails = await getNormalizedVerifiedEmails(ctx, userId);
    if (!emails.includes(invite.email)) {
      fail("INVITE_EMAIL_MISMATCH", "Este convite é para outro e-mail.");
    }
    await acceptTenantInvite(ctx, invite, userId, { type: "user", userId });
    // Apps liberados, com o endereço para abrir cada um.
    const apps: { clientId: Id<"clients">; name: string; url: string | null }[] = [];
    for (const g of await ctx.db
      .query("grants")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect()) {
      if (g.tenantId !== invite.tenantId || apps.some((a) => a.clientId === g.clientId)) continue;
      const client = await ctx.db.get("clients", g.clientId);
      if (!client || client.disabled) continue;
      const first = client.redirectUris.find((u) => u.startsWith("https://"));
      apps.push({
        clientId: g.clientId,
        name: client.name,
        url: first ? new URL(first).origin : null,
      });
    }
    return { apps };
  },
});

export const listPending = internalQuery({
  args: { tenantId: v.id("tenants") },
  handler: async (ctx, { tenantId }) =>
    (await pendingTenantInvites(ctx, tenantId)).map(toPublicTenantInvite),
});
