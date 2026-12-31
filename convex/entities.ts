import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, internalQuery, type QueryCtx } from "./_generated/server";
import { recordAudit, withAuditOrigin } from "./audit";
import { fail } from "./lib/errors";
import { assertKey } from "./lib/keys";
import { actor } from "./lib/validators";

export async function getEntityType(ctx: QueryCtx, tenantId: Id<"tenants">, key: string) {
  return await ctx.db
    .query("entityTypes")
    .withIndex("by_tenant_key", (q) => q.eq("tenantId", tenantId).eq("key", key))
    .unique();
}

/** Profundidade máxima da hierarquia, para cortar ciclo ou dado corrompido. */
export const MAX_DEPTH = 32;

/** `ancestorId` é a própria entidade ou um ascendente dela? */
export async function isSelfOrDescendant(
  ctx: QueryCtx,
  entityId: Id<"entities">,
  ancestorId: Id<"entities">,
): Promise<boolean> {
  let current: Id<"entities"> | undefined = entityId;
  for (let depth = 0; current && depth < MAX_DEPTH; depth++) {
    if (current === ancestorId) return true;
    const doc: { parentId?: Id<"entities"> } | null = await ctx.db.get("entities", current);
    current = doc?.parentId;
  }
  return false;
}

/** Nome comparável: sem acento, sem diferença de maiúsculas e de espaços nas pontas. */
export function comparableName(name: string) {
  return name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
}

/** Recusa se o pai (ou a raiz, sem pai) já tem outra filha com o mesmo nome, de qualquer tipo. */
async function assertSiblingNameFree(
  ctx: QueryCtx,
  tenantId: Id<"tenants">,
  parentId: Id<"entities"> | undefined,
  name: string,
  exceptId?: Id<"entities">,
) {
  const wanted = comparableName(name);
  for await (const sibling of ctx.db
    .query("entities")
    .withIndex("by_tenant_parent", (q) => q.eq("tenantId", tenantId).eq("parentId", parentId))) {
    if (sibling._id !== exceptId && comparableName(sibling.name) === wanted) {
      fail("ENTITY_NAME_TAKEN", `Já existe "${sibling.name}" no mesmo nível.`);
    }
  }
}

export const createType = internalMutation({
  args: {
    actor,
    auditOrigin: v.optional(v.string()),
    tenantId: v.id("tenants"),
    key: v.string(),
    name: v.string(),
  },
  handler: async (ctx, args) => {
    assertKey(args.key, "Tipo de entidade");
    if (!(await ctx.db.get("tenants", args.tenantId))) fail("NOT_FOUND", "Tenant não existe.");
    if (await getEntityType(ctx, args.tenantId, args.key)) {
      fail("ENTITY_TYPE_TAKEN", `Tipo "${args.key}" já existe.`);
    }
    const id = await ctx.db.insert("entityTypes", {
      tenantId: args.tenantId,
      key: args.key,
      name: args.name,
    });
    await recordAudit(ctx, {
      actor: args.actor,
      action: "entity_type.created",
      target: { type: "entity_type", id },
      tenantId: args.tenantId,
      details: withAuditOrigin({ key: args.key }, args.auditOrigin),
    });
    return id;
  },
});

export const listTypes = internalQuery({
  args: { tenantId: v.id("tenants") },
  handler: async (ctx, { tenantId }) =>
    await ctx.db
      .query("entityTypes")
      .withIndex("by_tenant_key", (q) => q.eq("tenantId", tenantId))
      .take(500),
});

export const create = internalMutation({
  args: {
    actor,
    auditOrigin: v.optional(v.string()),
    tenantId: v.id("tenants"),
    type: v.string(),
    name: v.string(),
    parentId: v.optional(v.id("entities")),
    externalId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    if (!(await getEntityType(ctx, args.tenantId, args.type))) {
      fail("UNKNOWN_ENTITY_TYPE", `Tipo "${args.type}" não existe neste tenant.`);
    }
    if (args.parentId) {
      const parent = await ctx.db.get("entities", args.parentId);
      if (!parent || parent.tenantId !== args.tenantId) {
        fail("INVALID_PARENT", "A entidade pai não existe neste tenant.");
      }
    }
    if (args.externalId !== undefined) {
      const dup = await ctx.db
        .query("entities")
        .withIndex("by_tenant_type_externalId", (q) =>
          q.eq("tenantId", args.tenantId).eq("type", args.type).eq("externalId", args.externalId),
        )
        .first();
      if (dup) fail("EXTERNAL_ID_TAKEN", `externalId "${args.externalId}" já existe.`);
    }
    await assertSiblingNameFree(ctx, args.tenantId, args.parentId, args.name);
    const id = await ctx.db.insert("entities", {
      tenantId: args.tenantId,
      type: args.type,
      name: args.name,
      parentId: args.parentId,
      externalId: args.externalId,
    });
    await recordAudit(ctx, {
      actor: args.actor,
      action: "entity.created",
      target: { type: "entity", id },
      tenantId: args.tenantId,
      details: withAuditOrigin({ type: args.type, name: args.name }, args.auditOrigin),
    });
    return id;
  },
});

export const listByType = internalQuery({
  args: { tenantId: v.id("tenants"), type: v.string() },
  handler: async (ctx, { tenantId, type }) =>
    await ctx.db
      .query("entities")
      .withIndex("by_tenant_type", (q) => q.eq("tenantId", tenantId).eq("type", type))
      .take(1000),
});

export const listAll = internalQuery({
  args: { tenantId: v.id("tenants") },
  handler: async (ctx, { tenantId }) =>
    await ctx.db
      .query("entities")
      .withIndex("by_tenant_type", (q) => q.eq("tenantId", tenantId))
      .take(2000),
});

/** Entidade do tenant, ou `null` se não existe ou é de outro tenant. */
export const get = internalQuery({
  args: { tenantId: v.id("tenants"), entityId: v.id("entities") },
  handler: async (ctx, { tenantId, entityId }) => {
    const entity = await ctx.db.get("entities", entityId);
    return entity && entity.tenantId === tenantId ? entity : null;
  },
});

/** Entidades do tenant paginadas por cursor, com filtro opcional de tipo. */
export const listPage = internalQuery({
  args: {
    tenantId: v.id("tenants"),
    type: v.optional(v.string()),
    paginationOpts: paginationOptsValidator,
  },
  handler: async (ctx, { tenantId, type, paginationOpts }) =>
    await ctx.db
      .query("entities")
      .withIndex("by_tenant_type", (q) =>
        type === undefined
          ? q.eq("tenantId", tenantId)
          : q.eq("tenantId", tenantId).eq("type", type),
      )
      .paginate(paginationOpts),
});

async function requireTenantEntity(
  ctx: QueryCtx,
  tenantId: Id<"tenants">,
  entityId: Id<"entities">,
) {
  const entity = await ctx.db.get("entities", entityId);
  if (!entity || entity.tenantId !== tenantId) fail("NOT_FOUND", "Entidade não existe.");
  return entity;
}

/** Edita nome, pai e externalId (`null` limpa). O tipo não muda. */
export const update = internalMutation({
  args: {
    actor,
    auditOrigin: v.optional(v.string()),
    tenantId: v.id("tenants"),
    entityId: v.id("entities"),
    name: v.optional(v.string()),
    parentId: v.optional(v.union(v.id("entities"), v.null())),
    externalId: v.optional(v.union(v.string(), v.null())),
  },
  handler: async (ctx, args) => {
    const entity = await requireTenantEntity(ctx, args.tenantId, args.entityId);
    const patch: Partial<Doc<"entities">> = {};
    const changed: string[] = [];

    if (args.name !== undefined && args.name !== entity.name) {
      patch.name = args.name;
      changed.push("name");
    }
    if (args.parentId !== undefined && (args.parentId ?? undefined) !== entity.parentId) {
      if (args.parentId !== null) {
        const parent = await ctx.db.get("entities", args.parentId);
        if (!parent || parent.tenantId !== args.tenantId) {
          fail("INVALID_PARENT", "A entidade pai não existe neste tenant.");
        }
        // O novo pai não pode ser a própria entidade nem um descendente dela (ciclo).
        if (await isSelfOrDescendant(ctx, args.parentId, entity._id)) {
          fail("INVALID_PARENT", "A entidade pai não pode ser ela mesma nem um descendente.");
        }
      }
      patch.parentId = args.parentId ?? undefined;
      changed.push("parentId");
    }
    if (args.externalId !== undefined && (args.externalId ?? undefined) !== entity.externalId) {
      if (args.externalId !== null) {
        const dup = await ctx.db
          .query("entities")
          .withIndex("by_tenant_type_externalId", (q) =>
            q
              .eq("tenantId", args.tenantId)
              .eq("type", entity.type)
              .eq("externalId", args.externalId as string),
          )
          .first();
        if (dup && dup._id !== entity._id) {
          fail("EXTERNAL_ID_TAKEN", `externalId "${args.externalId}" já existe.`);
        }
      }
      patch.externalId = args.externalId ?? undefined;
      changed.push("externalId");
    }

    if (patch.name !== undefined || "parentId" in patch) {
      await assertSiblingNameFree(
        ctx,
        args.tenantId,
        "parentId" in patch ? patch.parentId : entity.parentId,
        patch.name ?? entity.name,
        entity._id,
      );
    }
    if (changed.length > 0) await ctx.db.patch("entities", entity._id, patch);
    await recordAudit(ctx, {
      actor: args.actor,
      action: "entity.updated",
      target: { type: "entity", id: entity._id },
      tenantId: args.tenantId,
      details: withAuditOrigin({ changed }, args.auditOrigin),
    });
    return entity._id;
  },
});

/** Alguma dimensão de grant ou de convite pendente do tenant aponta para a entidade? */
async function isEntityInUse(ctx: QueryCtx, tenantId: Id<"tenants">, entityId: Id<"entities">) {
  const clients = await ctx.db
    .query("clients")
    .withIndex("by_tenant", (q) => q.eq("tenantId", tenantId))
    .collect();
  for (const client of clients) {
    const schema = await ctx.db
      .query("accessSchemas")
      .withIndex("by_client", (q) => q.eq("clientId", client._id))
      .unique();
    if (schema?.dimensions.some((d) => d.within?.includes(entityId))) return true;
    for await (const g of ctx.db
      .query("grants")
      .withIndex("by_client_user", (q) => q.eq("clientId", client._id))) {
      if (g.dimensions.some((d) => d.entityId === entityId)) return true;
    }
    for await (const i of ctx.db
      .query("invites")
      .withIndex("by_client_status_expiresAt", (q) =>
        q.eq("clientId", client._id).eq("status", "pending"),
      )) {
      if (i.dimensions.some((d) => d.entityId === entityId)) return true;
    }
  }
  return false;
}

/** Apaga a entidade. Recusa se tem filhos ou se algum grant/convite pendente depende dela. */
export const remove = internalMutation({
  args: {
    actor,
    auditOrigin: v.optional(v.string()),
    tenantId: v.id("tenants"),
    entityId: v.id("entities"),
  },
  handler: async (ctx, args) => {
    const entity = await requireTenantEntity(ctx, args.tenantId, args.entityId);
    const child = await ctx.db
      .query("entities")
      .withIndex("by_parent", (q) => q.eq("parentId", entity._id))
      .first();
    if (child) fail("ENTITY_HAS_CHILDREN", "A entidade tem filhas; apague ou mova-as antes.");
    if (await isEntityInUse(ctx, args.tenantId, entity._id)) {
      fail(
        "ENTITY_IN_USE",
        "Há grants, convites pendentes ou travas de app que usam esta entidade.",
      );
    }
    await ctx.db.delete("entities", entity._id);
    await recordAudit(ctx, {
      actor: args.actor,
      action: "entity.deleted",
      target: { type: "entity", id: entity._id },
      tenantId: args.tenantId,
      details: withAuditOrigin({ type: entity.type, name: entity.name }, args.auditOrigin),
    });
    return entity._id;
  },
});
