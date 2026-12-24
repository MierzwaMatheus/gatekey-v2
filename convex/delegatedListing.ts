// Quem o gestor delegado alcança, em páginas e por índice. Este arquivo só escolhe candidatos: quem
// decide o que aparece continua sendo `grantCoveredByManager`, chamado sobre os grants reais.
//
// Dois caminhos, com o mesmo resultado:
// - por entidade: percorre a árvore abaixo das entidades do gestor e lê, em cada uma, só quem tem
//   acesso nela (`grantEntities` / `pendingAccessEntities`);
// - app inteiro: para quem gerencia o app todo, enquanto o índice não foi preenchido e quando a
//   árvore do gestor é grande demais para uma consulta por entidade.
import type { Doc, Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import {
  grantCoveredByManager,
  type ClientManagerScope,
  type DimensionEntry,
  type IsInside,
} from "./delegatedScope";
import { MAX_DEPTH } from "./entities";
import type { PermissionsLike } from "./lib/grantInput";
import { isLookupReady } from "./lib/lookupState";

/**
 * Folga dentro dos limites do Convex por consulta (4.096 leituras de índice, 32.000 documentos).
 * Nenhum deles corta o resultado: só mudam o tamanho da página ou o caminho.
 */
export const LISTING_LIMITS = {
  /** Entidades na árvore do gestor; acima disso, lê o app inteiro. */
  treeSize: 1000,
  /** Linhas do índice por página, somando todas as entidades. */
  indexRows: 16_000,
  /** Grants (ou acessos guardados) por página na leitura do app inteiro. */
  scanRows: 1000,
};
export type ListingLimits = typeof LISTING_LIMITS;

/** Página de candidatos. `next` é de onde continuar; `null` = acabou. */
export type KeyPage<K> = { keys: K[]; next: K | null };
type Target = { profile: string; dimensions: DimensionEntry[] } & PermissionsLike;
export type ManagerListing = {
  covers: (target: Target) => Promise<boolean>;
  userPage: (after: Id<"users"> | null, limit: number) => Promise<KeyPage<Id<"users">>>;
  invitePage: (
    after: Id<"tenantInvites"> | null,
    limit: number,
  ) => Promise<KeyPage<Id<"tenantInvites">>>;
};

/** `isSelfOrDescendant` que lembra os pais já lidos: a mesma entidade se repete em muitos grants. */
function rememberParents(ctx: QueryCtx): IsInside {
  const parents = new Map<Id<"entities">, Id<"entities"> | undefined>();
  return async (entityId, ancestorId) => {
    let current: Id<"entities"> | undefined = entityId;
    for (let depth = 0; current && depth < MAX_DEPTH; depth++) {
      if (current === ancestorId) return true;
      if (!parents.has(current)) {
        parents.set(current, (await ctx.db.get("entities", current))?.parentId);
      }
      current = parents.get(current);
    }
    return false;
  };
}

/** As entidades e tudo abaixo delas, ou `null` se passar de `max`. */
export async function entityTree(
  ctx: QueryCtx,
  tenantId: Id<"tenants">,
  roots: Iterable<Id<"entities">>,
  max: number,
): Promise<Doc<"entities">[] | null> {
  const found = new Map<Id<"entities">, Doc<"entities">>();
  let level: Doc<"entities">[] = [];
  for (const id of new Set(roots)) {
    const doc = await ctx.db.get("entities", id);
    if (doc && doc.tenantId === tenantId) level.push(doc);
  }
  // Mesma profundidade que a autorização aceita ao subir da filha até a raiz.
  for (let depth = 0; level.length > 0 && depth < MAX_DEPTH; depth++) {
    const fresh = level.filter((e) => !found.has(e._id));
    for (const e of fresh) found.set(e._id, e);
    if (found.size > max) return null;
    level = [];
    for (const e of fresh) {
      const children = await ctx.db
        .query("entities")
        .withIndex("by_tenant_parent", (q) => q.eq("tenantId", tenantId).eq("parentId", e._id))
        .take(max - found.size + 1);
      level.push(...children);
      if (found.size + level.length > max) return null;
    }
  }
  return [...found.values()];
}

/**
 * Entidades por onde achar todos os alvos possíveis. Um alvo coberto tem, em CADA dimensão do perfil
 * gestor, entidades dentro das do gestor; então basta procurar por uma dimensão. Usa a mais funda
 * (da qual nenhuma outra do perfil depende), que tem a menor árvore.
 */
function searchRoots(
  scope: Extract<ClientManagerScope, { kind: "scoped" }>,
  schema: Doc<"accessSchemas">,
): Set<Id<"entities">> {
  const roots = new Set<Id<"entities">>();
  for (const manager of scope.managerGrants) {
    const own = schema.profiles.find((p) => p.key === manager.profile)?.dimensions ?? [];
    const parents = new Set(
      schema.dimensions.filter((d) => own.includes(d.key)).map((d) => d.dependsOn),
    );
    const key = own.find((k) => !parents.has(k));
    for (const d of manager.dimensions) if (d.dimension === key) roots.add(d.entityId);
  }
  return roots;
}

/** Lê `count` linhas depois de `after`, em ordem de `K`. */
type Read<K, T = K> = (after: K | null, count: number) => Promise<T[]>;

/**
 * Junta várias listas ordenadas numa página só, em ordem e sem repetir. Uma lista que voltou cheia
 * pode ter mais itens, então a página para no último item dela.
 */
export async function mergePage<K extends string>(
  sources: Read<K>[],
  after: K | null,
  limit: number,
  rowBudget: number,
): Promise<KeyPage<K>> {
  const perSource = Math.max(
    1,
    Math.min(limit + 1, Math.floor(rowBudget / Math.max(1, sources.length))),
  );
  const lists = await Promise.all(sources.map((read) => read(after, perSource)));
  let safeUntil: K | null = null;
  for (const list of lists) {
    const last = list.at(-1);
    if (last === undefined || list.length < perSource) continue;
    if (safeUntil === null || last < safeUntil) safeUntil = last;
  }
  const known = [...new Set(lists.flat())]
    .filter((k) => safeUntil === null || k <= safeUntil)
    .sort((a, b) => (a < b ? -1 : 1));
  const keys = known.slice(0, limit);
  const more = safeUntil !== null || known.length > keys.length;
  return { keys, next: more ? keys.at(-1)! : null };
}

/** Página lendo o app inteiro em ordem de dono e ficando com quem tem algo coberto. */
async function scanPage<K extends string, T>(
  read: Read<K, T>,
  keyOf: (row: T) => K,
  isCandidate: (row: T) => Promise<boolean>,
  { after, limit, rows: count }: { after: K | null; limit: number; rows: number },
): Promise<KeyPage<K>> {
  const rows = await read(after, count);
  const truncated = rows.length === count;
  const lastKey = truncated ? keyOf(rows.at(-1)!) : null;
  const keys: K[] = [];
  let previous: K | null = null;
  let taken = false;
  for (const row of rows) {
    const key = keyOf(row);
    if (key !== previous) {
      if (keys.length === limit) return { keys, next: previous };
      // As linhas do último dono podem ter sido cortadas: ele fica para a próxima página.
      if (key === lastKey && previous !== null) return { keys, next: previous };
      previous = key;
      taken = false;
    }
    // Página inteira de um dono só: vai como candidato, a conferência final lê tudo dele.
    if (!taken && (key === lastKey || (await isCandidate(row)))) {
      keys.push(key);
      taken = true;
    }
  }
  return { keys, next: lastKey };
}

export async function managerListing(
  ctx: QueryCtx,
  {
    client,
    scope,
    schema,
  }: { client: Doc<"clients">; scope: ClientManagerScope; schema: Doc<"accessSchemas"> },
  overrides: Partial<ListingLimits> = {},
): Promise<ManagerListing> {
  const limits = { ...LISTING_LIMITS, ...overrides };
  const clientId = client._id;
  const inside = rememberParents(ctx);
  const covers = (target: Target) => grantCoveredByManager(ctx, scope, target, schema, inside);

  const roots = scope.kind === "scoped" ? searchRoots(scope, schema) : null;
  let tree: Promise<Id<"entities">[] | null> | undefined;
  /** Entidades onde procurar, ou `null` para ler o app inteiro. */
  const searchIn = async (kind: "grants" | "pendingAccess") => {
    if (roots === null || !(await isLookupReady(ctx, kind))) return null;
    tree ??= entityTree(ctx, client.tenantId, roots, limits.treeSize).then(
      (found) => found && found.map((e) => e._id),
    );
    return await tree;
  };

  return {
    covers,
    userPage: async (after, limit) => {
      const entityIds = await searchIn("grants");
      if (entityIds === null) {
        return await scanPage(
          async (from: Id<"users"> | null, count) =>
            await ctx.db
              .query("grants")
              .withIndex("by_client_user", (q) =>
                from ? q.eq("clientId", clientId).gt("userId", from) : q.eq("clientId", clientId),
              )
              .take(count),
          (g) => g.userId,
          covers,
          { after, limit, rows: limits.scanRows },
        );
      }
      const sources = entityIds.map((entityId): Read<Id<"users">> => async (from, count) => {
        const rows = await ctx.db
          .query("grantEntities")
          .withIndex("by_client_entity_user", (q) => {
            const inEntity = q.eq("clientId", clientId).eq("entityId", entityId);
            return from ? inEntity.gt("userId", from) : inEntity;
          })
          .take(count);
        return rows.map((r) => r.userId);
      });
      return await mergePage(sources, after, limit, limits.indexRows);
    },
    invitePage: async (after, limit) => {
      const entityIds = await searchIn("pendingAccess");
      if (entityIds === null) {
        return await scanPage(
          async (from: Id<"tenantInvites"> | null, count) =>
            await ctx.db
              .query("pendingAppAccess")
              .withIndex("by_client_invite", (q) =>
                from ? q.eq("clientId", clientId).gt("inviteId", from) : q.eq("clientId", clientId),
              )
              .take(count),
          (p) => p.inviteId,
          async (p) => {
            for (const g of p.grants) {
              if (await covers(g)) return true;
            }
            return false;
          },
          { after, limit, rows: limits.scanRows },
        );
      }
      const sources = entityIds.map(
        (entityId): Read<Id<"tenantInvites">> =>
          async (from, count) => {
            const rows = await ctx.db
              .query("pendingAccessEntities")
              .withIndex("by_client_entity_invite", (q) => {
                const inEntity = q.eq("clientId", clientId).eq("entityId", entityId);
                return from ? inEntity.gt("inviteId", from) : inEntity;
              })
              .take(count);
            return rows.map((r) => r.inviteId);
          },
      );
      return await mergePage(sources, after, limit, limits.indexRows);
    },
  };
}
