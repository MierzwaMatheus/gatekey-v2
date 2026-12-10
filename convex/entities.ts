import { v } from "convex/values";
import type { Id } from "./_generated/dataModel";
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
const MAX_DEPTH = 32;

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
