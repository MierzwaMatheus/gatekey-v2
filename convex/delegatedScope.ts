import type { Doc, Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { getAccessSchema } from "./accessSchema";
import { isSuperAdminUser } from "./admin/auth";
import { isSelfOrDescendant } from "./entities";
import type { GrantInput } from "./grants";
import { fail } from "./lib/errors";
import { grantPermissions, type PermissionsLike } from "./lib/grantInput";
import { isUserBlocked } from "./oidc/store";
import { isSuspendedIn } from "./suspension";

export type DimensionEntry = { dimension: string; entityId: Id<"entities"> };

export type ManagerGrant = {
  profile: string;
  permissions: string[];
  dimensions: DimensionEntry[];
};

export type ClientManagerScope =
  { kind: "none" } | { kind: "full" } | { kind: "scoped"; managerGrants: ManagerGrant[] };

export type ManagedClientEntry = {
  tenantId: Id<"tenants">;
  client: Doc<"clients">;
  scope: Exclude<ClientManagerScope, { kind: "none" }>;
};

async function isTenantAdmin(ctx: QueryCtx, userId: Id<"users">, tenantId: Id<"tenants">) {
  if (await isSuperAdminUser(ctx, userId)) return true;
  const membership = await ctx.db
    .query("tenantMembers")
    .withIndex("by_tenant_user", (q) => q.eq("tenantId", tenantId).eq("userId", userId))
    .unique();
  return membership?.role === "admin";
}

/**
 * Resolve o poder de gestão de usuários de `userId` em `clientId`:
 * - `full`: super admin, admin do tenant, ou portador de grant `managesUsers` sem dimensões (ex.: Root).
 * - `scoped`: portador de grant(s) `managesUsers` com dimensões (ex.: Administrador da empresa).
 * - `none`: sem permissão ou suspenso no client.
 */
export async function resolveClientManagerScope(
  ctx: QueryCtx,
  userId: Id<"users">,
  clientId: Id<"clients">,
): Promise<ClientManagerScope> {
  const client = await ctx.db.get("clients", clientId);
  if (!client) return { kind: "none" };
  if (await isTenantAdmin(ctx, userId, client.tenantId)) return { kind: "full" };
  if (
    (await isSuspendedIn(ctx, userId, clientId)) ||
    (await isUserBlocked(ctx, userId, client.tenantId, client._id))
  ) {
    return { kind: "none" };
  }

  const schema = await getAccessSchema(ctx, clientId);
  if (!schema) return { kind: "none" };
  const managingProfiles = new Map(
    schema.profiles.filter((p) => p.managesUsers).map((p) => [p.key, p]),
  );
  if (managingProfiles.size === 0) return { kind: "none" };

  const grants = await ctx.db
    .query("grants")
    .withIndex("by_user_client", (q) => q.eq("userId", userId).eq("clientId", clientId))
    .collect();

  const managerGrants: ManagerGrant[] = [];
  for (const g of grants) {
    const profile = managingProfiles.get(g.profile);
    if (!profile) continue;
    if (profile.dimensions.length === 0) return { kind: "full" };
    managerGrants.push({
      profile: g.profile,
      permissions: grantPermissions(g),
      dimensions: g.dimensions,
    });
  }
  return managerGrants.length > 0 ? { kind: "scoped", managerGrants } : { kind: "none" };
}

/** `entityId` é `ancestorId` ou está abaixo dela? */
export type IsInside = (entityId: Id<"entities">, ancestorId: Id<"entities">) => Promise<boolean>;

async function singleGrantCovers(
  isInside: IsInside,
  manager: ManagerGrant,
  target: {
    profile: string;
    dimensions: DimensionEntry[];
  } & PermissionsLike,
  schema: Doc<"accessSchemas">,
): Promise<boolean> {
  const mProfile = schema.profiles.find((p) => p.key === manager.profile);
  const tProfile = schema.profiles.find((p) => p.key === target.profile);
  if (!mProfile || !tProfile) return false;
  if (mProfile.dimensions.length === 0) return true;

  const allowedPermissions = new Set(manager.permissions);
  const effectivePermissions =
    target.permissions !== undefined
      ? target.permissions
      : target.scopes !== undefined || target.modifiers !== undefined
        ? grantPermissions(target)
        : (tProfile.defaultPermissions ?? tProfile.defaultScopes ?? []);
  if (effectivePermissions.some((p) => !allowedPermissions.has(p))) return false;

  // O perfil alvo precisa ter todas as dimensões do perfil gestor (ex.: Root [] nunca cabe em Admin ["empresa"]).
  for (const dimKey of mProfile.dimensions) {
    if (!tProfile.dimensions.includes(dimKey)) return false;
    const mEntities = manager.dimensions
      .filter((d) => d.dimension === dimKey)
      .map((d) => d.entityId);
    const tEntities = target.dimensions
      .filter((d) => d.dimension === dimKey)
      .map((d) => d.entityId);
    if (mEntities.length === 0 || tEntities.length === 0) return false;
    for (const te of tEntities) {
      let covered = false;
      for (const me of mEntities) {
        if (await isInside(te, me)) {
          covered = true;
          break;
        }
      }
      if (!covered) return false;
    }
  }
  return true;
}

/**
 * Verifica se um grant alvo está dentro do alcance do gestor. Listas longas passam um `isInside`
 * que lembra o que já leu; a regra é a mesma.
 */
export async function grantCoveredByManager(
  ctx: QueryCtx,
  scope: ClientManagerScope,
  target: {
    profile: string;
    dimensions: DimensionEntry[];
  } & PermissionsLike,
  schema: Doc<"accessSchemas">,
  isInside: IsInside = (entityId, ancestorId) => isSelfOrDescendant(ctx, entityId, ancestorId),
): Promise<boolean> {
  if (scope.kind === "none") return false;
  if (scope.kind === "full") return true;
  for (const m of scope.managerGrants) {
    if (await singleGrantCovers(isInside, m, target, schema)) return true;
  }
  return false;
}

/**
 * Valida que todos os grants enviados pertencem ao escopo do gestor e preserva
 * quaisquer grants existentes do usuário que estejam fora do escopo (ex.: outra empresa).
 */
export async function mergeScopedGrants(
  ctx: QueryCtx,
  scope: ClientManagerScope,
  existing: ({
    profile: string;
    dimensions: DimensionEntry[];
  } & PermissionsLike)[],
  submitted: GrantInput[],
  schema: Doc<"accessSchemas">,
): Promise<GrantInput[]> {
  if (scope.kind === "none") {
    fail("FORBIDDEN", "Sem permissão para gerenciar usuários deste app.");
  }
  if (scope.kind === "full") return submitted;

  for (const g of submitted) {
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
    if (!ok) {
      fail("FORBIDDEN", "Você só pode gerenciar acessos dentro do seu escopo.");
    }
  }

  const preserved: GrantInput[] = [];
  for (const g of existing) {
    const covered = await grantCoveredByManager(ctx, scope, g, schema);
    if (!covered) {
      preserved.push({
        profile: g.profile,
        permissions: grantPermissions(g),
        dimensions: g.dimensions,
      });
    }
  }
  return [...preserved, ...submitted];
}

/** Lista os clients onde `userId` tem gestão delegada (`managesUsers`) sem ser admin do tenant. */
export async function listManagedClientsByUser(
  ctx: QueryCtx,
  userId: Id<"users">,
): Promise<ManagedClientEntry[]> {
  const grants = await ctx.db
    .query("grants")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .take(500);
  const seenClients = new Set<Id<"clients">>();
  const out: ManagedClientEntry[] = [];
  for (const g of grants) {
    if (seenClients.has(g.clientId)) continue;
    seenClients.add(g.clientId);
    const client = await ctx.db.get("clients", g.clientId);
    if (!client || client.disabled) continue;
    const scope = await resolveClientManagerScope(ctx, userId, g.clientId);
    if (scope.kind === "none") continue;
    out.push({ tenantId: client.tenantId, client, scope });
  }
  return out;
}
