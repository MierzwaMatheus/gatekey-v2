import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import {
  internalMutation,
  internalQuery,
  type ActionCtx,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { getAccessSchema } from "./accessSchema";
import { requireVerifiedUser, userActor } from "./admin/auth";
import {
  grantCoveredByManager,
  listManagedClientsByUser,
  mergeScopedGrants,
  resolveClientManagerScope,
  type ClientManagerScope,
} from "./delegatedScope";
import {
  LISTING_LIMITS,
  entityTree,
  managerListing,
  type KeyPage,
  type ListingLimits,
  type ManagerListing,
} from "./delegatedListing";
import { MAX_DEPTH } from "./entities";
import { listGrants, setUserClientGrants, validateGrantSet, type GrantInput } from "./grants";
import { normalizeEmail } from "./lib/emails";
import { fail } from "./lib/errors";
import { dimensionTypes } from "./lib/accessSchemaRules";
import { grantInput, grantPermissions } from "./lib/grantInput";
import { findUserIdByEmail, getPrimaryEmail } from "./lib/userEmails";
import { isSuspendedIn } from "./suspension";
import { findOpenTenantInvite, isOpenTenantInvite } from "./tenantInvites";
import { assertUserInTenant, belongsToTenant } from "./tenantUsers";
import { getEffectivePrefs } from "./userPrefs";

export type ScopedUserGrant = {
  _id: Id<"grants">;
  profile: string;
  permissions: string[];
  dimensions: { dimension: string; entityId: Id<"entities"> }[];
};

export type ScopedUserRow = {
  userId: Id<"users">;
  email: string | null;
  name: string | null;
  grants: ScopedUserGrant[];
  suspended: boolean;
};

export type ScopedInviteRow = {
  inviteId: Id<"tenantInvites">;
  email: string;
  name: string | null;
  expiresAt: number;
  grants: {
    profile: string;
    permissions: string[];
    dimensions: { dimension: string; entityId: Id<"entities"> }[];
  }[];
};

async function displayName(ctx: QueryCtx, userId: Id<"users">): Promise<string | null> {
  const prefs = await getEffectivePrefs(ctx, userId, null);
  if (prefs.name?.trim()) return prefs.name.trim();
  const profile = await ctx.db
    .query("userProfiles")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .unique();
  const name = (profile?.metadata as Record<string, unknown> | undefined)?.name;
  return typeof name === "string" && name.trim() ? name : null;
}

async function requireClientManager(ctx: QueryCtx, userId: Id<"users">, clientId: Id<"clients">) {
  const client = await ctx.db.get("clients", clientId);
  if (!client) fail("NOT_FOUND", "Client não existe.");
  const scope = await resolveClientManagerScope(ctx, userId, clientId);
  if (scope.kind === "none") {
    fail("FORBIDDEN", "Sem permissão para gerenciar usuários deste app.");
  }
  const schema = await getAccessSchema(ctx, clientId);
  if (!schema) fail("NO_ACCESS_SCHEMA", "O client ainda não tem accessSchema.");
  return { client, scope, schema };
}

export async function listManagedAppsForUser(ctx: QueryCtx, userId: Id<"users">) {
  const entries = await listManagedClientsByUser(ctx, userId);
  const out = [];
  for (const e of entries) {
    const tenant = await ctx.db.get("tenants", e.tenantId);
    const schema = await getAccessSchema(ctx, e.client._id);
    if (!tenant || !schema) continue;
    out.push({
      tenantId: tenant._id,
      tenantName: tenant.name,
      tenantSlug: tenant.slug,
      client: {
        _id: e.client._id,
        clientId: e.client.clientId,
        name: e.client.name,
        disabled: e.client.disabled,
      },
      schema,
      scopeKind: e.scope.kind,
      managerGrants: e.scope.kind === "scoped" ? e.scope.managerGrants : [],
    });
  }
  return out;
}

export const MAX_PAGE = 200;
const DEFAULT_PAGE = 100;

export type PageOptions = { cursor?: string | null; limit?: number };
const pageSize = (limit = DEFAULT_PAGE) => Math.max(1, Math.min(Math.floor(limit), MAX_PAGE));

export const byEmail = (a: { email: string | null }, b: { email: string | null }) =>
  (a.email ?? "").localeCompare(b.email ?? "");

/** A pessoa com os acessos que o gestor alcança, ou `null` se não alcança nenhum. */
async function scopedUserRow(
  ctx: QueryCtx,
  listing: ManagerListing,
  userId: Id<"users">,
  clientId: Id<"clients">,
): Promise<ScopedUserRow | null> {
  const grants: ScopedUserGrant[] = [];
  for (const g of await listGrants(ctx, userId, clientId)) {
    if (!(await listing.covers(g))) continue;
    grants.push({
      _id: g._id,
      profile: g.profile,
      permissions: grantPermissions(g),
      dimensions: g.dimensions,
    });
  }
  if (grants.length === 0) return null;
  return {
    userId,
    email: await getPrimaryEmail(ctx, userId),
    name: await displayName(ctx, userId),
    grants,
    suspended: await isSuspendedIn(ctx, userId, clientId),
  };
}

/** O convite aberto com os acessos que o gestor alcança, ou `null`. */
async function scopedInviteRow(
  ctx: QueryCtx,
  listing: ManagerListing,
  inviteId: Id<"tenantInvites">,
  client: Doc<"clients">,
): Promise<ScopedInviteRow | null> {
  const invite = await ctx.db.get("tenantInvites", inviteId);
  if (!invite || invite.tenantId !== client.tenantId || !isOpenTenantInvite(invite)) return null;
  const access = await ctx.db
    .query("pendingAppAccess")
    .withIndex("by_invite_client", (q) => q.eq("inviteId", inviteId).eq("clientId", client._id))
    .unique();
  const grants: ScopedInviteRow["grants"] = [];
  for (const g of access?.grants ?? []) {
    if (!(await listing.covers(g))) continue;
    grants.push({
      profile: g.profile,
      permissions: grantPermissions(g),
      dimensions: g.dimensions,
    });
  }
  if (grants.length === 0) return null;
  return {
    inviteId,
    email: invite.email,
    name: invite.name ?? null,
    expiresAt: invite.expiresAt,
    grants,
  };
}

async function rowsOf<K, R>(keys: K[], load: (key: K) => Promise<R | null>): Promise<R[]> {
  const out: R[] = [];
  for (const key of keys) {
    const row = await load(key);
    if (row !== null) out.push(row);
  }
  return out;
}

/** Todas as páginas de candidatos, na mesma consulta. */
async function everyKey<K>(
  page: (after: K | null, limit: number) => Promise<KeyPage<K>>,
): Promise<K[]> {
  const out: K[] = [];
  let after: K | null = null;
  do {
    const { keys, next }: KeyPage<K> = await page(after, Infinity);
    out.push(...keys);
    after = next;
  } while (after !== null);
  return out;
}

/**
 * Uma página das pessoas do gestor. A ordem entre páginas é a do id; dentro da página, a do e-mail.
 * A página pode vir menor que `limit` (até vazia) e ainda haver mais: só `nextCursor: null` encerra.
 */
export async function scopedUsersPage(
  ctx: QueryCtx,
  actorUserId: Id<"users">,
  clientId: Id<"clients">,
  { cursor, limit }: PageOptions,
  limits?: Partial<ListingLimits>,
): Promise<{ users: ScopedUserRow[]; nextCursor: string | null }> {
  const manager = await requireClientManager(ctx, actorUserId, clientId);
  const listing = await managerListing(ctx, manager, limits);
  const after = cursor ? ctx.db.normalizeId("users", cursor) : null;
  if (cursor && !after) fail("INVALID_CURSOR", "Cursor inválido.");
  const { keys, next } = await listing.userPage(after, pageSize(limit));
  const users = await rowsOf(keys, (id) => scopedUserRow(ctx, listing, id, clientId));
  return { users: users.sort(byEmail), nextCursor: next };
}

/** Todas as pessoas do gestor numa consulta só. Listas muito grandes: use `scopedUsersPage`. */
export async function listScopedUsers(
  ctx: QueryCtx,
  actorUserId: Id<"users">,
  clientId: Id<"clients">,
  limits?: Partial<ListingLimits>,
): Promise<ScopedUserRow[]> {
  const manager = await requireClientManager(ctx, actorUserId, clientId);
  const listing = await managerListing(ctx, manager, limits);
  const keys = await everyKey(listing.userPage);
  const users = await rowsOf(keys, (id) => scopedUserRow(ctx, listing, id, clientId));
  return users.sort(byEmail);
}

export async function listScopedEntities(
  ctx: QueryCtx,
  actorUserId: Id<"users">,
  clientId: Id<"clients">,
  limits: Partial<ListingLimits> = {},
): Promise<Doc<"entities">[]> {
  const { client, scope, schema } = await requireClientManager(ctx, actorUserId, clientId);
  const wholeTenant = async () =>
    await ctx.db
      .query("entities")
      .withIndex("by_tenant_type", (q) => q.eq("tenantId", client.tenantId))
      .collect();
  if (scope.kind === "full") return await wholeTenant();

  // As entidades do gestor e as filhas, dos tipos que o app usa.
  const roots = new Set(scope.managerGrants.flatMap((m) => m.dimensions.map((d) => d.entityId)));
  const usedTypes = new Set(schema.dimensions.flatMap((d) => dimensionTypes(d)));
  const { treeSize } = { ...LISTING_LIMITS, ...limits };
  const tree =
    (await entityTree(ctx, client.tenantId, roots, treeSize)) ??
    entitiesUnder(await wholeTenant(), roots);
  return tree
    .filter((e) => usedTypes.has(e.type))
    .sort((a, b) =>
      a.type === b.type ? a._creationTime - b._creationTime : a.type < b.type ? -1 : 1,
    );
}

/** O mesmo que `entityTree`, com as entidades do tenant já lidas. */
function entitiesUnder(all: Doc<"entities">[], roots: Set<Id<"entities">>): Doc<"entities">[] {
  const parents = new Map(all.map((e) => [e._id, e.parentId]));
  return all.filter((e) => {
    let current: Id<"entities"> | undefined = e._id;
    for (let depth = 0; current && depth < MAX_DEPTH; depth++) {
      if (roots.has(current)) return true;
      current = parents.get(current);
    }
    return false;
  });
}

/** Uma página dos convites abertos do gestor; mesmas regras de `scopedUsersPage`. */
export async function scopedInvitesPage(
  ctx: QueryCtx,
  actorUserId: Id<"users">,
  clientId: Id<"clients">,
  { cursor, limit }: PageOptions,
  limits?: Partial<ListingLimits>,
): Promise<{ invites: ScopedInviteRow[]; nextCursor: string | null }> {
  const manager = await requireClientManager(ctx, actorUserId, clientId);
  const listing = await managerListing(ctx, manager, limits);
  const after = cursor ? ctx.db.normalizeId("tenantInvites", cursor) : null;
  if (cursor && !after) fail("INVALID_CURSOR", "Cursor inválido.");
  const { keys, next } = await listing.invitePage(after, pageSize(limit));
  const invites = await rowsOf(keys, (id) => scopedInviteRow(ctx, listing, id, manager.client));
  return { invites: invites.sort(byEmail), nextCursor: next };
}

export async function listScopedInvites(
  ctx: QueryCtx,
  actorUserId: Id<"users">,
  clientId: Id<"clients">,
  limits?: Partial<ListingLimits>,
): Promise<ScopedInviteRow[]> {
  const manager = await requireClientManager(ctx, actorUserId, clientId);
  const listing = await managerListing(ctx, manager, limits);
  const keys = await everyKey(listing.invitePage);
  const invites = await rowsOf(keys, (id) => scopedInviteRow(ctx, listing, id, manager.client));
  return invites.sort(byEmail);
}

export async function setScopedUserAccess(
  ctx: MutationCtx,
  {
    actorUserId,
    clientId,
    userId,
    grants,
    auditOrigin,
    allowNewInScope = false,
  }: {
    actorUserId: Id<"users">;
    clientId: Id<"clients">;
    userId: Id<"users">;
    grants: GrantInput[];
    auditOrigin?: string;
    allowNewInScope?: boolean;
  },
): Promise<number> {
  const { client, scope, schema } = await requireClientManager(ctx, actorUserId, clientId);
  if (!allowNewInScope) {
    await assertUserInTenant(ctx, client.tenantId, userId);
  }
  if (scope.kind === "scoped" && actorUserId === userId) {
    fail("FORBIDDEN", "Gestores delegados não podem editar os próprios acessos.");
  }
  const existing = await ctx.db
    .query("grants")
    .withIndex("by_user_client", (q) => q.eq("userId", userId).eq("clientId", clientId))
    .collect();
  if (scope.kind === "scoped" && !allowNewInScope) {
    let hasCovered = false;
    for (const g of existing) {
      if (await grantCoveredByManager(ctx, scope, g, schema)) {
        hasCovered = true;
        break;
      }
    }
    if (!hasCovered) {
      fail(
        "FORBIDDEN",
        "Usuário fora do seu escopo. Use o convite por e-mail para adicionar alguém novo.",
      );
    }
  }
  const merged = await mergeScopedGrants(ctx, scope, existing, grants, schema);
  return await setUserClientGrants(ctx, {
    actor: userActor(actorUserId),
    auditOrigin,
    clientId,
    userId,
    grants: merged,
  });
}

export async function setScopedInviteAccess(
  ctx: MutationCtx,
  {
    actorUserId,
    inviteId,
    clientId,
    grants,
    auditOrigin,
  }: {
    actorUserId: Id<"users">;
    inviteId: Id<"tenantInvites">;
    clientId: Id<"clients">;
    grants: GrantInput[];
    auditOrigin?: string;
  },
): Promise<null> {
  const { client, scope, schema } = await requireClientManager(ctx, actorUserId, clientId);
  const invite = await ctx.db.get("tenantInvites", inviteId);
  if (!invite || invite.tenantId !== client.tenantId || invite.status !== "pending") {
    fail("INVITE_NOT_PENDING", "Convite já usado, revogado ou vencido.");
  }
  const existingRow = await ctx.db
    .query("pendingAppAccess")
    .withIndex("by_invite_client", (q) => q.eq("inviteId", inviteId).eq("clientId", clientId))
    .unique();
  const merged = await mergeScopedGrants(ctx, scope, existingRow?.grants ?? [], grants, schema);
  await ctx.runMutation(internal.tenantInvites.setPendingAccess, {
    actor: userActor(actorUserId),
    auditOrigin,
    inviteId,
    clientId,
    grants: merged,
  });
  return null;
}

export const prepareInviteOrGrant = internalMutation({
  args: {
    actorUserId: v.id("users"),
    clientId: v.id("clients"),
    email: v.string(),
    grants: v.array(v.object(grantInput)),
    auditOrigin: v.optional(v.string()),
  },
  handler: async (
    ctx,
    { actorUserId, clientId, email, grants, auditOrigin },
  ): Promise<
    | { kind: "granted"; userId: Id<"users"> }
    | { kind: "existing_invite"; inviteId: Id<"tenantInvites"> }
    | { kind: "needs_invite"; tenantId: Id<"tenants">; email: string }
  > => {
    if (grants.length === 0) {
      fail("INVALID_REQUEST", "Informe ao menos um acesso para convidar.");
    }
    const { client, scope, schema } = await requireClientManager(ctx, actorUserId, clientId);
    // Valida sintaxe do schema + limites do gestor antes de qualquer escrita.
    await validateGrantSet(ctx, client, grants);
    for (const g of grants) {
      const ok = await grantCoveredByManager(
        ctx,
        scope,
        {
          profile: g.profile,
          permissions: g.permissions,
          dimensions: g.dimensions ?? [],
        },
        schema,
      );
      if (!ok) fail("FORBIDDEN", "Você só pode conceder acessos dentro do seu escopo.");
    }

    const normalized = normalizeEmail(email);
    const existingUserId = await findUserIdByEmail(ctx, normalized);
    if (existingUserId && (await belongsToTenant(ctx, client.tenantId, existingUserId))) {
      await setScopedUserAccess(ctx, {
        actorUserId,
        clientId,
        userId: existingUserId,
        grants,
        auditOrigin,
        allowNewInScope: true,
      });
      return { kind: "granted", userId: existingUserId };
    }

    const open = await findOpenTenantInvite(ctx, client.tenantId, normalized);
    if (open) {
      await setScopedInviteAccess(ctx, {
        actorUserId,
        inviteId: open._id,
        clientId,
        grants,
        auditOrigin,
      });
      return { kind: "existing_invite", inviteId: open._id };
    }

    return { kind: "needs_invite", tenantId: client.tenantId, email: normalized };
  },
});

export const setScopedInviteAccessInternal = internalMutation({
  args: {
    actorUserId: v.id("users"),
    inviteId: v.id("tenantInvites"),
    clientId: v.id("clients"),
    grants: v.array(v.object(grantInput)),
    auditOrigin: v.optional(v.string()),
  },
  handler: async (ctx, args) => await setScopedInviteAccess(ctx, args),
});

export async function runInviteOrGrantScoped(
  ctx: ActionCtx,
  {
    actorUserId,
    clientId,
    email,
    name,
    grants,
    auditOrigin,
  }: {
    actorUserId: Id<"users">;
    clientId: Id<"clients">;
    email: string;
    name?: string;
    grants: GrantInput[];
    auditOrigin?: string;
  },
): Promise<
  | { kind: "granted"; userId: Id<"users"> }
  | { kind: "invited"; inviteId: Id<"tenantInvites">; link: string | null; emailSent: boolean }
> {
  const prep = await ctx.runMutation(internal.delegatedUsers.prepareInviteOrGrant, {
    actorUserId,
    clientId,
    email,
    grants,
    auditOrigin,
  });
  if (prep.kind === "granted") return { kind: "granted", userId: prep.userId };
  if (prep.kind === "existing_invite") {
    return { kind: "invited", inviteId: prep.inviteId, link: null, emailSent: false };
  }

  const { inviteId, link, emailSent } = await ctx.runAction(internal.tenantInvites.send, {
    actor: userActor(actorUserId),
    auditOrigin,
    invitedBy: actorUserId,
    tenantId: prep.tenantId,
    email: prep.email,
    name,
    forProfile:
      grants.length === 1
        ? { clientId, profile: grants[0]!.profile, dimensions: grants[0]!.dimensions }
        : undefined,
  });
  await ctx.runMutation(internal.delegatedUsers.setScopedInviteAccessInternal, {
    actorUserId,
    inviteId,
    clientId,
    grants,
    auditOrigin,
  });
  return { kind: "invited", inviteId, link, emailSent };
}

// Wrappers internos para o router HTTP usar com token do usuário.
export const listManagedAppsInternal = internalQuery({
  args: { userId: v.id("users") },
  handler: async (ctx, { userId }) => await listManagedAppsForUser(ctx, userId),
});

const pageArgs = {
  actorUserId: v.id("users"),
  clientId: v.id("clients"),
  cursor: v.optional(v.string()),
  limit: v.optional(v.number()),
};

export const scopedUsersPageInternal = internalQuery({
  args: pageArgs,
  handler: async (ctx, { actorUserId, clientId, ...page }) =>
    await scopedUsersPage(ctx, actorUserId, clientId, page),
});

export const scopedInvitesPageInternal = internalQuery({
  args: pageArgs,
  handler: async (ctx, { actorUserId, clientId, ...page }) =>
    await scopedInvitesPage(ctx, actorUserId, clientId, page),
});

export const listScopedEntitiesInternal = internalQuery({
  args: { actorUserId: v.id("users"), clientId: v.id("clients") },
  handler: async (ctx, { actorUserId, clientId }) =>
    await listScopedEntities(ctx, actorUserId, clientId),
});

export const setScopedUserAccessInternal = internalMutation({
  args: {
    actorUserId: v.id("users"),
    clientId: v.id("clients"),
    userId: v.id("users"),
    grants: v.array(v.object(grantInput)),
    auditOrigin: v.optional(v.string()),
  },
  handler: async (ctx, args) => await setScopedUserAccess(ctx, args),
});

export const verifyCaller = internalQuery({
  args: {},
  handler: async (ctx) => await requireVerifiedUser(ctx),
});

export type { ClientManagerScope };
