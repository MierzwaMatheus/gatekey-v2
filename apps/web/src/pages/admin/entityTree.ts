import type { Doc } from "../../lib/convexApi";

export type EntityDoc = Doc<"entities">;
export type EntityTypeDoc = Doc<"entityTypes">;

export type ParentFilterValue = "all" | "none" | "with_parent" | string;

export interface EntityIndex {
  byId: Map<string, EntityDoc>;
  childrenByParent: Map<string, EntityDoc[]>;
  typeNameByKey: Map<string, string>;
}

export function buildEntityIndex(
  entities: readonly EntityDoc[],
  types: readonly EntityTypeDoc[],
): EntityIndex {
  const byId = new Map<string, EntityDoc>();
  const childrenByParent = new Map<string, EntityDoc[]>();
  const typeNameByKey = new Map<string, string>(types.map((t) => [t.key, t.name]));

  for (const ent of entities) {
    byId.set(ent._id, ent);
    if (ent.parentId) {
      const list = childrenByParent.get(ent.parentId) ?? [];
      list.push(ent);
      childrenByParent.set(ent.parentId, list);
    }
  }

  for (const list of childrenByParent.values()) {
    list.sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
  }

  return { byId, childrenByParent, typeNameByKey };
}

/** Retorna a própria entidade e todos os descendentes para impedir ciclos no seletor de pai. */
export function collectDescendantIds(
  entityId: string,
  childrenByParent: ReadonlyMap<string, readonly EntityDoc[]>,
): Set<string> {
  const blocked = new Set<string>([entityId]);
  const stack = [entityId];
  while (stack.length > 0) {
    const current = stack.pop()!;
    for (const child of childrenByParent.get(current) ?? []) {
      if (!blocked.has(child._id)) {
        blocked.add(child._id);
        stack.push(child._id);
      }
    }
  }
  return blocked;
}

export interface ParentFilterOption {
  parent: EntityDoc;
  typeName: string;
  count: number;
}

export interface ParentFilterSummary {
  total: number;
  withoutParentCount: number;
  withParentCount: number;
  parents: ParentFilterOption[];
}

export function buildParentFilters(
  entitiesOfType: readonly EntityDoc[],
  index: EntityIndex,
): ParentFilterSummary {
  let withoutParentCount = 0;
  let withParentCount = 0;
  const countsByParent = new Map<string, number>();

  for (const ent of entitiesOfType) {
    if (!ent.parentId) {
      withoutParentCount++;
    } else {
      withParentCount++;
      countsByParent.set(ent.parentId, (countsByParent.get(ent.parentId) ?? 0) + 1);
    }
  }

  const parents: ParentFilterOption[] = [];
  for (const [parentId, count] of countsByParent.entries()) {
    const parent = index.byId.get(parentId);
    if (!parent) continue;
    parents.push({
      parent,
      typeName: index.typeNameByKey.get(parent.type) ?? parent.type,
      count,
    });
  }

  parents.sort((a, b) => {
    const byType = a.typeName.localeCompare(b.typeName, "pt-BR");
    return byType !== 0 ? byType : a.parent.name.localeCompare(b.parent.name, "pt-BR");
  });

  return {
    total: entitiesOfType.length,
    withoutParentCount,
    withParentCount,
    parents,
  };
}

export function filterEntities(
  entitiesOfType: readonly EntityDoc[],
  parentFilter: ParentFilterValue,
  search: string,
): EntityDoc[] {
  const needle = search.trim().toLowerCase();
  return entitiesOfType
    .filter((ent) => {
      if (parentFilter === "none" && ent.parentId) return false;
      if (parentFilter === "with_parent" && !ent.parentId) return false;
      if (
        parentFilter !== "all" &&
        parentFilter !== "none" &&
        parentFilter !== "with_parent" &&
        ent.parentId !== parentFilter
      ) {
        return false;
      }
      if (!needle) return true;
      return (
        ent.name.toLowerCase().includes(needle) ||
        (ent.externalId?.toLowerCase().includes(needle) ?? false)
      );
    })
    .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
}

export interface ChildTypeGroup {
  typeKey: string;
  typeName: string;
  items: EntityDoc[];
}

export function groupChildrenByType(
  children: readonly EntityDoc[],
  types: readonly EntityTypeDoc[],
): ChildTypeGroup[] {
  const byType = new Map<string, EntityDoc[]>();
  for (const child of children) {
    const list = byType.get(child.type) ?? [];
    list.push(child);
    byType.set(child.type, list);
  }

  const groups: ChildTypeGroup[] = [];
  const seen = new Set<string>();
  for (const t of types) {
    const items = byType.get(t.key);
    if (items && items.length > 0) {
      groups.push({ typeKey: t.key, typeName: t.name, items });
      seen.add(t.key);
    }
  }
  for (const [key, items] of byType.entries()) {
    if (!seen.has(key)) {
      groups.push({ typeKey: key, typeName: key, items });
    }
  }
  return groups;
}

export function suggestChildType(
  parentId: string,
  currentType: string,
  childrenByParent: ReadonlyMap<string, readonly EntityDoc[]>,
  types: readonly EntityTypeDoc[],
): string {
  const existing = childrenByParent.get(parentId);
  const firstChild = existing?.[0];
  if (firstChild) {
    return firstChild.type;
  }
  const other = types.find((t) => t.key !== currentType);
  return other ? other.key : currentType;
}
