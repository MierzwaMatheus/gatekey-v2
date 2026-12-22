import { paginationOptsValidator, type PaginationResult } from "convex/server";
import { listUserSessions, revokeUserSession } from "./account/sessions";
import { v } from "convex/values";
import { accessSchemaFields } from "./schema/access";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, internalQuery } from "./_generated/server";
import { listMyApps, type MyApp } from "./account/apps";
import {
  addSuperAdminByEmail,
  listSuperAdmins,
  removeSuperAdmin,
  type SuperAdminRow,
} from "./superAdmins";
import { themePreference } from "./schema/userPrefs";
import { clearMfaLock } from "./lib/mfaLockout";
import { getEffectivePrefs, updatePrefs } from "./userPrefs";
import { getAccessSchema } from "./accessSchema";
import { listAllByClient } from "./announcements";
import {
  assertUserIsClientAdmin,
  assertUserIsSuperAdmin,
  assertUserIsTenantAdmin,
  isSuperAdminUser,
  userActor,
} from "./admin/auth";
import type { PendingAccessItem } from "./admin/access";
import { toPublicClient, type PublicClient } from "./admin/clients";
import type { ClientUserGrants } from "./admin/grants";
import type { SigningKeyMetadata } from "./admin/keys";
import type { PublicInvite } from "./invites";
import { notificationAudience } from "./schema/notifications";
import { fail } from "./lib/errors";
import {
  applyAddLines,
  applyRevokeItems,
  bulkAddLine,
  bulkRevokeItem,
  listAppAccessRows,
  previewAddLines,
  previewRevokeItems,
  type AddPreviewLine,
  type AppAccessRow,
  type RevokePreview,
} from "./bulkAccess";
import { grantInput } from "./lib/grantInput";
import {
  assertUserInTenant,
  inviteAccessOverview,
  listInviteRows,
  listTenantUsers,
  userAccessOverview,
} from "./tenantUsers";
import type { AuditEntryLabeled } from "./lib/auditLabels";
import { getPrimaryEmail } from "./lib/userEmails";
import {
  actor as actorValidator,
  branding,
  clientSessionConfig,
  loginPageConfig,
  mapper,
  mfaPolicy,
  sessionConfigPatch,
  signupMode,
  userPrefsMode,
} from "./lib/validators";

// ---- Autorização para actions do MCP ----------------------------------------

export const assertTenantAdmin = internalQuery({
  args: { userId: v.id("users"), tenantId: v.id("tenants") },
  handler: async (
    ctx,
    { userId, tenantId },
  ): Promise<{ userId: Id<"users">; isSuperAdmin: boolean }> => {
    return await assertUserIsTenantAdmin(ctx, userId, tenantId);
  },
});

export const assertClientAdmin = internalQuery({
  args: { userId: v.id("users"), clientId: v.id("clients") },
  handler: async (
    ctx,
    { userId, clientId },
  ): Promise<{ userId: Id<"users">; isSuperAdmin: boolean; tenantId: Id<"tenants"> }> => {
    const { isSuperAdmin, client } = await assertUserIsClientAdmin(ctx, userId, clientId);
    return { userId, isSuperAdmin, tenantId: client.tenantId };
  },
});

// ---- Tenants ----------------------------------------------------------------

export const tenantsMe = internalQuery({
  args: { userId: v.id("users") },
  handler: async (ctx, { userId }): Promise<{ userId: Id<"users">; isSuperAdmin: boolean }> => {
    if (!(await ctx.db.get("users", userId))) {
      fail("UNAUTHENTICATED", "Usuário não encontrado.");
    }
    const isSuperAdmin = await isSuperAdminUser(ctx, userId);
    return { userId, isSuperAdmin };
  },
});

export const tenantsList = internalQuery({
  args: { userId: v.id("users") },
  handler: async (ctx, { userId }): Promise<Doc<"tenants">[]> => {
    if (!(await ctx.db.get("users", userId))) {
      fail("UNAUTHENTICATED", "Usuário não encontrado.");
    }
    return await ctx.runQuery(internal.tenants.listAdministeredByUser, { userId });
  },
});

export const tenantsCreate = internalMutation({
  args: {
    userId: v.id("users"),
    slug: v.string(),
    name: v.string(),
    branding: v.optional(branding),
    mfaPolicy: v.optional(mfaPolicy),
    sessionDefaults: v.optional(sessionConfigPatch),
  },
  handler: async (ctx, { userId, ...args }): Promise<Id<"tenants">> => {
    await assertUserIsSuperAdmin(ctx, userId);
    return await ctx.runMutation(internal.tenants.create, {
      actor: userActor(userId),
      auditOrigin: "mcp",
      ...args,
    });
  },
});

export const tenantsUpdate = internalMutation({
  args: {
    userId: v.id("users"),
    tenantId: v.id("tenants"),
    name: v.optional(v.string()),
    branding: v.optional(branding),
    mfaPolicy: v.optional(mfaPolicy),
    sessionDefaults: v.optional(sessionConfigPatch),
  },
  handler: async (ctx, { userId, ...args }): Promise<Id<"tenants">> => {
    await assertUserIsTenantAdmin(ctx, userId, args.tenantId);
    return await ctx.runMutation(internal.tenants.update, {
      actor: userActor(userId),
      auditOrigin: "mcp",
      ...args,
    });
  },
});

// ---- Clients ----------------------------------------------------------------

export const clientsListByTenant = internalQuery({
  args: { userId: v.id("users"), tenantId: v.id("tenants") },
  handler: async (ctx, { userId, tenantId }): Promise<PublicClient[]> => {
    await assertUserIsTenantAdmin(ctx, userId, tenantId);
    const docs = await ctx.runQuery(internal.clients.listByTenant, { tenantId });
    return docs.map(toPublicClient);
  },
});

export const clientsUpdate = internalMutation({
  args: {
    userId: v.id("users"),
    clientId: v.id("clients"),
    name: v.optional(v.string()),
    publicId: v.optional(v.string()),
    redirectUris: v.optional(v.array(v.string())),
    postLogoutRedirectUris: v.optional(v.array(v.string())),
    webOrigins: v.optional(v.array(v.string())),
    backchannelLogoutUri: v.optional(v.union(v.string(), v.null())),
    backchannelOnGrantChange: v.optional(v.boolean()),
    allowGoogleLogin: v.optional(v.boolean()),
    requireMfa: v.optional(v.boolean()),
    signupMode: v.optional(signupMode),
    defaultProfile: v.optional(v.union(v.string(), v.null())),
    userPrefsMode: v.optional(userPrefsMode),
    session: v.optional(clientSessionConfig),
    mappers: v.optional(v.array(mapper)),
    branding: v.optional(branding),
    loginPage: v.optional(v.union(loginPageConfig, v.null())),
    disabled: v.optional(v.boolean()),
    managementScopes: v.optional(v.array(v.string())),
  },
  handler: async (ctx, { userId, ...args }): Promise<Id<"clients">> => {
    await assertUserIsClientAdmin(ctx, userId, args.clientId);
    return await ctx.runMutation(internal.clients.update, {
      actor: userActor(userId),
      auditOrigin: "mcp",
      ...args,
    });
  },
});

// ---- Access Schema ----------------------------------------------------------

export const accessSchemaGet = internalQuery({
  args: { userId: v.id("users"), clientId: v.id("clients") },
  handler: async (ctx, { userId, clientId }): Promise<Doc<"accessSchemas"> | null> => {
    await assertUserIsClientAdmin(ctx, userId, clientId);
    return await getAccessSchema(ctx, clientId);
  },
});

export const accessSchemaSet = internalMutation({
  args: {
    userId: v.id("users"),
    clientId: v.id("clients"),
    ...accessSchemaFields,
  },
  handler: async (ctx, { userId, ...args }): Promise<number> => {
    await assertUserIsClientAdmin(ctx, userId, args.clientId);
    return await ctx.runMutation(internal.accessSchema.set, {
      actor: userActor(userId),
      auditOrigin: "mcp",
      ...args,
    });
  },
});

// ---- Entidades --------------------------------------------------------------

export const entitiesListTypes = internalQuery({
  args: { userId: v.id("users"), tenantId: v.id("tenants") },
  handler: async (ctx, { userId, tenantId }): Promise<Doc<"entityTypes">[]> => {
    await assertUserIsTenantAdmin(ctx, userId, tenantId);
    return await ctx.runQuery(internal.entities.listTypes, { tenantId });
  },
});

export const entitiesCreateType = internalMutation({
  args: {
    userId: v.id("users"),
    tenantId: v.id("tenants"),
    key: v.string(),
    name: v.string(),
  },
  handler: async (ctx, { userId, ...args }): Promise<Id<"entityTypes">> => {
    await assertUserIsTenantAdmin(ctx, userId, args.tenantId);
    return await ctx.runMutation(internal.entities.createType, {
      actor: userActor(userId),
      auditOrigin: "mcp",
      ...args,
    });
  },
});

export const entitiesListByType = internalQuery({
  args: { userId: v.id("users"), tenantId: v.id("tenants"), type: v.string() },
  handler: async (ctx, { userId, tenantId, type }): Promise<Doc<"entities">[]> => {
    await assertUserIsTenantAdmin(ctx, userId, tenantId);
    return await ctx.runQuery(internal.entities.listByType, { tenantId, type });
  },
});

export const entitiesListAll = internalQuery({
  args: { userId: v.id("users"), tenantId: v.id("tenants") },
  handler: async (ctx, { userId, tenantId }): Promise<Doc<"entities">[]> => {
    await assertUserIsTenantAdmin(ctx, userId, tenantId);
    return await ctx.runQuery(internal.entities.listAll, { tenantId });
  },
});

export const entitiesCreate = internalMutation({
  args: {
    userId: v.id("users"),
    tenantId: v.id("tenants"),
    type: v.string(),
    name: v.string(),
    parentId: v.optional(v.id("entities")),
    externalId: v.optional(v.string()),
  },
  handler: async (ctx, { userId, ...args }): Promise<Id<"entities">> => {
    await assertUserIsTenantAdmin(ctx, userId, args.tenantId);
    return await ctx.runMutation(internal.entities.create, {
      actor: userActor(userId),
      auditOrigin: "mcp",
      ...args,
    });
  },
});

export const entitiesUpdate = internalMutation({
  args: {
    userId: v.id("users"),
    tenantId: v.id("tenants"),
    entityId: v.id("entities"),
    name: v.optional(v.string()),
    parentId: v.optional(v.union(v.id("entities"), v.null())),
    externalId: v.optional(v.union(v.string(), v.null())),
  },
  handler: async (ctx, { userId, ...args }): Promise<Id<"entities">> => {
    await assertUserIsTenantAdmin(ctx, userId, args.tenantId);
    return await ctx.runMutation(internal.entities.update, {
      actor: userActor(userId),
      auditOrigin: "mcp",
      ...args,
    });
  },
});

export const entitiesRemove = internalMutation({
  args: {
    userId: v.id("users"),
    tenantId: v.id("tenants"),
    entityId: v.id("entities"),
  },
  handler: async (ctx, { userId, ...args }): Promise<Id<"entities">> => {
    await assertUserIsTenantAdmin(ctx, userId, args.tenantId);
    return await ctx.runMutation(internal.entities.remove, {
      actor: userActor(userId),
      auditOrigin: "mcp",
      ...args,
    });
  },
});

// ---- Grants -----------------------------------------------------------------

export const grantsListUsersByClient = internalQuery({
  args: {
    userId: v.id("users"),
    clientId: v.id("clients"),
    paginationOpts: paginationOptsValidator,
  },
  handler: async (
    ctx,
    { userId, clientId, paginationOpts },
  ): Promise<PaginationResult<ClientUserGrants>> => {
    await assertUserIsClientAdmin(ctx, userId, clientId);
    return await ctx.runQuery(internal.grants.listUsersByClient, { clientId, paginationOpts });
  },
});

export const grantsGrant = internalMutation({
  args: {
    actorUserId: v.id("users"),
    clientId: v.id("clients"),
    userId: v.id("users"),
    ...grantInput,
  },
  handler: async (ctx, { actorUserId, ...args }): Promise<Id<"grants">> => {
    await assertUserIsClientAdmin(ctx, actorUserId, args.clientId);
    return await ctx.runMutation(internal.grants.grant, {
      actor: userActor(actorUserId),
      auditOrigin: "mcp",
      ...args,
    });
  },
});

export const grantsRevoke = internalMutation({
  args: { userId: v.id("users"), grantId: v.id("grants") },
  handler: async (ctx, { userId, grantId }): Promise<number> => {
    const existing = await ctx.db.get("grants", grantId);
    if (!existing) fail("NOT_FOUND", "Grant não existe.");
    await assertUserIsTenantAdmin(ctx, userId, existing.tenantId);
    return await ctx.runMutation(internal.grants.revoke, {
      actor: userActor(userId),
      auditOrigin: "mcp",
      grantId,
    });
  },
});

// ---- Convites ---------------------------------------------------------------

export const invitesListPendingByClient = internalQuery({
  args: {
    userId: v.id("users"),
    clientId: v.id("clients"),
    paginationOpts: paginationOptsValidator,
  },
  handler: async (
    ctx,
    { userId, clientId, paginationOpts },
  ): Promise<PaginationResult<PublicInvite>> => {
    await assertUserIsClientAdmin(ctx, userId, clientId);
    return await ctx.runQuery(internal.invites.listPendingByClient, { clientId, paginationOpts });
  },
});

export const invitesRevoke = internalMutation({
  args: { userId: v.id("users"), inviteId: v.id("invites") },
  handler: async (ctx, { userId, inviteId }): Promise<void> => {
    const invite = await ctx.db.get("invites", inviteId);
    if (!invite) fail("NOT_FOUND", "Convite não existe.");
    await assertUserIsTenantAdmin(ctx, userId, invite.tenantId);
    await ctx.runMutation(internal.invites.revoke, {
      actor: userActor(userId),
      auditOrigin: "mcp",
      inviteId,
    });
  },
});

// ---- Acessos pendentes ------------------------------------------------------

export const accessListPendingByClient = internalQuery({
  args: {
    userId: v.id("users"),
    clientId: v.id("clients"),
    paginationOpts: paginationOptsValidator,
  },
  handler: async (
    ctx,
    { userId, clientId, paginationOpts },
  ): Promise<PaginationResult<PendingAccessItem>> => {
    await assertUserIsClientAdmin(ctx, userId, clientId);
    return await ctx.runQuery(internal.access.listPendingByClient, { clientId, paginationOpts });
  },
});

export const accessApprove = internalMutation({
  args: {
    userId: v.id("users"),
    accessId: v.id("clientAccess"),
    ...grantInput,
  },
  handler: async (ctx, { userId, ...args }): Promise<Id<"grants">> => {
    const row = await ctx.db.get("clientAccess", args.accessId);
    if (!row) fail("NOT_FOUND", "Solicitação de acesso não existe.");
    await assertUserIsTenantAdmin(ctx, userId, row.tenantId);
    return await ctx.runMutation(internal.access.approve, {
      actor: userActor(userId),
      auditOrigin: "mcp",
      ...args,
    });
  },
});

export const accessReject = internalMutation({
  args: {
    userId: v.id("users"),
    accessId: v.id("clientAccess"),
    reason: v.optional(v.string()),
  },
  handler: async (ctx, { userId, ...args }): Promise<void> => {
    const row = await ctx.db.get("clientAccess", args.accessId);
    if (!row) fail("NOT_FOUND", "Solicitação de acesso não existe.");
    await assertUserIsTenantAdmin(ctx, userId, row.tenantId);
    await ctx.runMutation(internal.access.reject, {
      actor: userActor(userId),
      auditOrigin: "mcp",
      ...args,
    });
  },
});

// ---- Audit log --------------------------------------------------------------

export const auditSearch = internalQuery({
  args: {
    userId: v.id("users"),
    tenantId: v.id("tenants"),
    paginationOpts: paginationOptsValidator,
    action: v.optional(v.string()),
    actor: v.optional(actorValidator),
    clientId: v.optional(v.id("clients")),
    from: v.optional(v.number()),
    to: v.optional(v.number()),
  },
  handler: async (ctx, { userId, ...args }): Promise<PaginationResult<AuditEntryLabeled>> => {
    await assertUserIsTenantAdmin(ctx, userId, args.tenantId);
    return await ctx.runQuery(internal.audit.searchLabeled, args);
  },
});

export const auditGetRetentionDays = internalQuery({
  args: { userId: v.id("users") },
  handler: async (ctx, { userId }): Promise<number> => {
    await assertUserIsSuperAdmin(ctx, userId);
    return await ctx.runQuery(internal.audit.getRetentionDays, {});
  },
});

export const auditSetRetentionDays = internalMutation({
  args: { userId: v.id("users"), days: v.number() },
  handler: async (ctx, { userId, days }): Promise<void> => {
    await assertUserIsSuperAdmin(ctx, userId);
    await ctx.runMutation(internal.audit.setRetentionDays, {
      actor: userActor(userId),
      auditOrigin: "mcp",
      days,
    });
  },
});

// ---- Chaves de assinatura ---------------------------------------------------

export const keysList = internalQuery({
  args: { userId: v.id("users") },
  handler: async (ctx, { userId }): Promise<SigningKeyMetadata[]> => {
    await assertUserIsSuperAdmin(ctx, userId);
    return await ctx.runQuery(internal.keyring.store.listKeys, {});
  },
});

// ---- Novidades e notificações (T15) -----------------------------------------

const announcementFields = {
  title: v.string(),
  description: v.string(),
  link: v.optional(v.string()),
  imageStorageIds: v.array(v.id("_storage")),
  audience: notificationAudience,
  expiresAt: v.number(),
};

export const announcementsList = internalQuery({
  args: { userId: v.id("users"), clientId: v.id("clients") },
  handler: async (ctx, { userId, clientId }) => {
    await assertUserIsClientAdmin(ctx, userId, clientId);
    return await listAllByClient(ctx, clientId);
  },
});

export const announcementsCreate = internalMutation({
  args: { userId: v.id("users"), clientId: v.id("clients"), ...announcementFields },
  handler: async (
    ctx,
    { userId, ...args },
  ): Promise<{ announcementId: Id<"announcements">; recipientCount: number }> => {
    await assertUserIsClientAdmin(ctx, userId, args.clientId);
    return await ctx.runMutation(internal.announcements.create, {
      actor: userActor(userId),
      auditOrigin: "mcp",
      ...args,
    });
  },
});

export const announcementsUpdate = internalMutation({
  args: { userId: v.id("users"), announcementId: v.id("announcements"), ...announcementFields },
  handler: async (
    ctx,
    { userId, ...args },
  ): Promise<{ announcementId: Id<"announcements">; recipientCount: number }> => {
    const existing = await ctx.db.get("announcements", args.announcementId);
    if (!existing) fail("NOT_FOUND", "Novidade não encontrada.");
    await assertUserIsClientAdmin(ctx, userId, existing.clientId);
    return await ctx.runMutation(internal.announcements.update, {
      actor: userActor(userId),
      auditOrigin: "mcp",
      ...args,
    });
  },
});

export const announcementsRemove = internalMutation({
  args: { userId: v.id("users"), announcementId: v.id("announcements") },
  handler: async (ctx, { userId, announcementId }): Promise<void> => {
    const existing = await ctx.db.get("announcements", announcementId);
    if (!existing) fail("NOT_FOUND", "Novidade não encontrada.");
    await assertUserIsClientAdmin(ctx, userId, existing.clientId);
    await ctx.runMutation(internal.announcements.remove, {
      actor: userActor(userId),
      auditOrigin: "mcp",
      announcementId,
    });
  },
});

export const notificationsList = internalQuery({
  args: { userId: v.id("users"), clientId: v.id("clients"), limit: v.optional(v.number()) },
  handler: async (ctx, { userId, clientId, limit }): Promise<Doc<"notifications">[]> => {
    await assertUserIsClientAdmin(ctx, userId, clientId);
    return await ctx.db
      .query("notifications")
      .withIndex("by_client_createdAt", (q) => q.eq("clientId", clientId))
      .order("desc")
      .take(Math.min(Math.max(limit ?? 50, 1), 200));
  },
});

export const notificationsSend = internalMutation({
  args: {
    userId: v.id("users"),
    clientId: v.id("clients"),
    title: v.string(),
    body: v.string(),
    link: v.optional(v.string()),
    audience: notificationAudience,
  },
  handler: async (
    ctx,
    { userId, ...args },
  ): Promise<{ notificationId: Id<"notifications">; recipientCount: number }> => {
    await assertUserIsClientAdmin(ctx, userId, args.clientId);
    return await ctx.runMutation(internal.notifications.create, {
      actor: userActor(userId),
      auditOrigin: "mcp",
      ...args,
    });
  },
});

/** Imagens atuais (o update pelo MCP preserva as enviadas pelo painel). */
export const announcementImages = internalQuery({
  args: { userId: v.id("users"), announcementId: v.id("announcements") },
  handler: async (ctx, { userId, announcementId }): Promise<Id<"_storage">[]> => {
    const existing = await ctx.db.get("announcements", announcementId);
    if (!existing) fail("NOT_FOUND", "Novidade não encontrada.");
    await assertUserIsClientAdmin(ctx, userId, existing.clientId);
    return existing.imageStorageIds;
  },
});

// ---- Usuários do tenant (#26) -----------------------------------------------

export const usersList = internalQuery({
  args: { userId: v.id("users"), tenantId: v.id("tenants") },
  handler: async (ctx, { userId, tenantId }) => {
    await assertUserIsTenantAdmin(ctx, userId, tenantId);
    return await listTenantUsers(ctx, tenantId);
  },
});

export const usersGetAccess = internalQuery({
  args: { userId: v.id("users"), tenantId: v.id("tenants"), targetUserId: v.id("users") },
  handler: async (ctx, { userId, tenantId, targetUserId }) => {
    await assertUserIsTenantAdmin(ctx, userId, tenantId);
    return await userAccessOverview(ctx, tenantId, targetUserId);
  },
});

export const usersSetAppAccess = internalMutation({
  args: {
    actorUserId: v.id("users"),
    clientId: v.id("clients"),
    userId: v.id("users"),
    grants: v.array(v.object(grantInput)),
  },
  handler: async (ctx, { actorUserId, ...args }): Promise<number> => {
    await assertUserIsClientAdmin(ctx, actorUserId, args.clientId);
    return await ctx.runMutation(internal.grants.setForUserClient, {
      actor: userActor(actorUserId),
      auditOrigin: "mcp",
      ...args,
    });
  },
});

export const usersSuspend = internalMutation({
  args: {
    actorUserId: v.id("users"),
    clientId: v.id("clients"),
    userId: v.id("users"),
    reason: v.optional(v.string()),
  },
  handler: async (ctx, { actorUserId, ...args }): Promise<null> => {
    await assertUserIsClientAdmin(ctx, actorUserId, args.clientId);
    await ctx.runMutation(internal.suspension.suspend, {
      actor: userActor(actorUserId),
      auditOrigin: "mcp",
      ...args,
    });
    return null;
  },
});

export const usersReactivate = internalMutation({
  args: { actorUserId: v.id("users"), clientId: v.id("clients"), userId: v.id("users") },
  handler: async (ctx, { actorUserId, ...args }): Promise<null> => {
    await assertUserIsClientAdmin(ctx, actorUserId, args.clientId);
    await ctx.runMutation(internal.suspension.reactivate, {
      actor: userActor(actorUserId),
      auditOrigin: "mcp",
      ...args,
    });
    return null;
  },
});

export const usersListInvites = internalQuery({
  args: { userId: v.id("users"), tenantId: v.id("tenants") },
  handler: async (ctx, { userId, tenantId }) => {
    await assertUserIsTenantAdmin(ctx, userId, tenantId);
    return await listInviteRows(ctx, tenantId);
  },
});

export const usersInviteOverview = internalQuery({
  args: { userId: v.id("users"), inviteId: v.id("tenantInvites") },
  handler: async (ctx, { userId, inviteId }) => {
    const view = await inviteAccessOverview(ctx, inviteId);
    await assertUserIsTenantAdmin(ctx, userId, view.invite.tenantId);
    return view;
  },
});

export const usersSetInviteAccess = internalMutation({
  args: {
    actorUserId: v.id("users"),
    inviteId: v.id("tenantInvites"),
    clientId: v.id("clients"),
    grants: v.array(v.object(grantInput)),
  },
  handler: async (ctx, { actorUserId, ...args }): Promise<null> => {
    await assertUserIsClientAdmin(ctx, actorUserId, args.clientId);
    await ctx.runMutation(internal.tenantInvites.setPendingAccess, {
      actor: userActor(actorUserId),
      auditOrigin: "mcp",
      ...args,
    });
    return null;
  },
});

export const usersRevokeInvite = internalMutation({
  args: { actorUserId: v.id("users"), inviteId: v.id("tenantInvites") },
  handler: async (ctx, { actorUserId, inviteId }): Promise<null> => {
    const invite = await ctx.db.get("tenantInvites", inviteId);
    if (!invite) fail("NOT_FOUND", "Convite não existe.");
    await assertUserIsTenantAdmin(ctx, actorUserId, invite.tenantId);
    await ctx.runMutation(internal.tenantInvites.revoke, {
      actor: userActor(actorUserId),
      auditOrigin: "mcp",
      inviteId,
    });
    return null;
  },
});

export const usersEmailForReset = internalQuery({
  args: { actorUserId: v.id("users"), tenantId: v.id("tenants"), userId: v.id("users") },
  handler: async (ctx, { actorUserId, tenantId, userId }) => {
    await assertUserIsTenantAdmin(ctx, actorUserId, tenantId);
    await assertUserInTenant(ctx, tenantId, userId);
    return await getPrimaryEmail(ctx, userId);
  },
});

export const usersUnlockMfa = internalMutation({
  args: { actorUserId: v.id("users"), tenantId: v.id("tenants"), userId: v.id("users") },
  handler: async (ctx, { actorUserId, tenantId, userId }): Promise<{ unlocked: boolean }> => {
    await assertUserIsTenantAdmin(ctx, actorUserId, tenantId);
    await assertUserInTenant(ctx, tenantId, userId);
    const unlocked = await clearMfaLock(ctx, userId, {
      actor: userActor(actorUserId),
      reason: "admin",
    });
    return { unlocked };
  },
});

// ---- Minha conta (qualquer usuário) ----------------------------------------------

export const meApps = internalQuery({
  args: { userId: v.id("users") },
  handler: async (ctx, { userId }): Promise<MyApp[]> => await listMyApps(ctx, userId),
});

export const meProfile = internalQuery({
  args: { userId: v.id("users") },
  handler: async (ctx, { userId }) => ({
    ...(await getEffectivePrefs(ctx, userId, null)),
    email: await getPrimaryEmail(ctx, userId),
  }),
});

export const meUpdateProfile = internalMutation({
  args: {
    userId: v.id("users"),
    name: v.optional(v.union(v.string(), v.null())),
    theme: v.optional(v.union(themePreference, v.null())),
    accentColor: v.optional(v.union(v.string(), v.null())),
  },
  handler: async (ctx, { userId, ...patch }) => {
    await updatePrefs(ctx, userId, null, patch);
  },
});

export const meSessions = internalQuery({
  args: { userId: v.id("users") },
  handler: async (ctx, { userId }) => await listUserSessions(ctx, userId),
});

export const meRevokeSession = internalMutation({
  args: { userId: v.id("users"), sessionId: v.string() },
  handler: async (ctx, { userId, sessionId }): Promise<boolean> =>
    await revokeUserSession(ctx, userId, sessionId),
});

// ---- Super admins -----------------------------------------------------------------

export const superAdminsList = internalQuery({
  args: { userId: v.id("users") },
  handler: async (ctx, { userId }): Promise<SuperAdminRow[]> => {
    await assertUserIsSuperAdmin(ctx, userId);
    return await listSuperAdmins(ctx, userId);
  },
});

export const superAdminsAdd = internalMutation({
  args: { userId: v.id("users"), email: v.string() },
  handler: async (ctx, { userId, email }): Promise<Id<"users">> => {
    await assertUserIsSuperAdmin(ctx, userId);
    return await addSuperAdminByEmail(ctx, userId, email, "mcp");
  },
});

export const superAdminsRemove = internalMutation({
  args: { userId: v.id("users"), targetUserId: v.id("users") },
  handler: async (ctx, { userId, targetUserId }) => {
    await assertUserIsSuperAdmin(ctx, userId);
    await removeSuperAdmin(ctx, userId, targetUserId, "mcp");
  },
});

export const usersSetTenantRole = internalMutation({
  args: {
    actorUserId: v.id("users"),
    tenantId: v.id("tenants"),
    userId: v.id("users"),
    role: v.union(v.literal("admin"), v.literal("member")),
  },
  handler: async (ctx, { actorUserId, tenantId, userId, role }) => {
    const { isSuperAdmin } = await assertUserIsTenantAdmin(ctx, actorUserId, tenantId);
    await assertUserInTenant(ctx, tenantId, userId);
    if (!isSuperAdmin && actorUserId === userId && role !== "admin") {
      fail("FORBIDDEN", "Você não pode remover seu próprio acesso de admin do tenant.");
    }
    await ctx.runMutation(internal.tenants.setMemberRole, {
      actor: userActor(actorUserId),
      auditOrigin: "mcp",
      tenantId,
      userId,
      role,
    });
  },
});

// ---- Acesso em lote ---------------------------------------------------------------

export const accessBulkList = internalQuery({
  args: { actorUserId: v.id("users"), clientId: v.id("clients") },
  handler: async (ctx, { actorUserId, clientId }): Promise<AppAccessRow[]> => {
    const { client } = await assertUserIsClientAdmin(ctx, actorUserId, clientId);
    return await listAppAccessRows(ctx, client);
  },
});

export const accessBulkPreviewAdd = internalQuery({
  args: { actorUserId: v.id("users"), clientId: v.id("clients"), lines: v.array(bulkAddLine) },
  handler: async (ctx, { actorUserId, clientId, lines }): Promise<AddPreviewLine[]> => {
    const { client } = await assertUserIsClientAdmin(ctx, actorUserId, clientId);
    return await previewAddLines(ctx, client, lines);
  },
});

export const accessBulkAdd = internalMutation({
  args: { actorUserId: v.id("users"), clientId: v.id("clients"), lines: v.array(bulkAddLine) },
  handler: async (ctx, { actorUserId, clientId, lines }) => {
    const { client } = await assertUserIsClientAdmin(ctx, actorUserId, clientId);
    return await applyAddLines(ctx, {
      actor: userActor(actorUserId),
      auditOrigin: "mcp",
      client,
      lines,
    });
  },
});

export const accessBulkPreviewRevoke = internalQuery({
  args: {
    actorUserId: v.id("users"),
    clientId: v.id("clients"),
    items: v.array(bulkRevokeItem),
  },
  handler: async (ctx, { actorUserId, clientId, items }): Promise<RevokePreview> => {
    const { client } = await assertUserIsClientAdmin(ctx, actorUserId, clientId);
    return await previewRevokeItems(ctx, client, items);
  },
});

export const accessBulkRevoke = internalMutation({
  args: {
    actorUserId: v.id("users"),
    clientId: v.id("clients"),
    items: v.array(bulkRevokeItem),
  },
  handler: async (ctx, { actorUserId, clientId, items }) => {
    const { client } = await assertUserIsClientAdmin(ctx, actorUserId, clientId);
    return await applyRevokeItems(ctx, {
      actor: userActor(actorUserId),
      auditOrigin: "mcp",
      client,
      items,
    });
  },
});
