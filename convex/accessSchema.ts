import { v } from "convex/values";
import { accessSchemaFields } from "./schema/access";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, internalQuery, type QueryCtx } from "./_generated/server";
import { recordAudit, withAuditOrigin } from "./audit";
import { getEntityType, isSelfOrDescendant } from "./entities";
import {
  dimensionTypes,
  isExclusiveProfile,
  unacceptedPermissions,
  unmetRequires,
  validateAccessSchema,
  type AccessSchemaInput,
} from "./lib/accessSchemaRules";
import { fail } from "./lib/errors";
import { actor } from "./lib/validators";

export async function getAccessSchema(ctx: QueryCtx, clientId: Id<"clients">) {
  return await ctx.db
    .query("accessSchemas")
    .withIndex("by_client", (q) => q.eq("clientId", clientId))
    .unique();
}

export const set = internalMutation({
  args: {
    actor,
    clientId: v.id("clients"),
    ...accessSchemaFields,
    auditOrigin: v.optional(v.string()),
  },
  handler: async (ctx, { actor, auditOrigin, clientId, ...input }) => {
    const client = await ctx.db.get("clients", clientId);
    if (!client) fail("NOT_FOUND", "Client não existe.");

    validateAccessSchema(input);

    for (const d of input.dimensions) {
      for (const type of dimensionTypes(d)) {
        if (!(await getEntityType(ctx, client.tenantId, type))) {
          fail("UNKNOWN_ENTITY_TYPE", `Dimensão "${d.key}": tipo "${type}" não existe.`);
        }
      }
      for (const entityId of d.within ?? []) {
        const entity = await ctx.db.get("entities", entityId);
        if (!entity || entity.tenantId !== client.tenantId) {
          fail("INVALID_WITHIN", `Dimensão "${d.key}": a trava cita entidade que não existe.`);
        }
      }
    }

    if (client.defaultProfile !== undefined) {
      const p = input.profiles.find((x) => x.key === client.defaultProfile);
      if (!p || !isExclusiveProfile(p)) {
        fail(
          "INVALID_DEFAULT_PROFILE",
          `defaultProfile "${client.defaultProfile}" precisa existir e não ter dimensões.`,
        );
      }
    }

    await assertGrantsStillFit(ctx, clientId, input);

    const current = await getAccessSchema(ctx, clientId);
    const version = (current?.version ?? 0) + 1;
    if (current) {
      // Gravar no formato novo apaga os campos antigos do documento.
      await ctx.db.patch("accessSchemas", current._id, {
        ...input,
        scopes: undefined,
        modifiers: undefined,
        version,
      });
    } else {
      await ctx.db.insert("accessSchemas", {
        tenantId: client.tenantId,
        clientId,
        ...input,
        version,
      });
    }
    await recordAudit(ctx, {
      actor,
      action: "access_schema.updated",
      target: { type: "client", id: clientId },
      tenantId: client.tenantId,
      clientId,
      details: withAuditOrigin({ version }, auditOrigin),
    });
    return version;
  },
});

/**
 * Não deixa o schema sumir com algo que um grant ainda usa: revogue o grant antes.
 * MVP: lê todos os grants do client (poucos por app).
 */
async function assertGrantsStillFit(
  ctx: QueryCtx,
  clientId: Id<"clients">,
  input: Omit<AccessSchemaInput, "dimensions"> & {
    dimensions: Doc<"accessSchemas">["dimensions"];
  },
) {
  const dims = new Map(input.dimensions.map((d) => [d.key, d]));
  const profiles = new Map(input.profiles.map((p) => [p.key, p]));
  const permissions = new Set(input.permissions.map((p) => p.key));
  const grants = await ctx.db
    .query("grants")
    .withIndex("by_client_user", (q) => q.eq("clientId", clientId))
    .collect();
  for (const g of grants) {
    const p = profiles.get(g.profile);
    const grantDims = new Set(g.dimensions.map((d) => d.dimension));
    const perDim = (k: string) => g.dimensions.filter((d) => d.dimension === k).length;
    const sameDims =
      p !== undefined &&
      grantDims.size === p.dimensions.length &&
      p.dimensions.every((k) => grantDims.has(k) && (perDim(k) === 1 || p.multiple?.includes(k)));
    // Grant ainda em scopes + modifiers: as permissões dele são a união dos dois.
    const granted = [...new Set([...g.scopes, ...g.modifiers])];
    if (
      !sameDims ||
      granted.some((k) => !permissions.has(k)) ||
      unacceptedPermissions(p, granted).length > 0 ||
      unmetRequires(input.permissions, granted).length > 0
    ) {
      fail("SCHEMA_IN_USE", `O grant ${g._id} usa algo que o novo schema remove ou muda.`);
    }
    for (const gd of g.dimensions) {
      const def = dims.get(gd.dimension);
      if (!def || !(await entityFitsDimension(ctx, gd.entityId, def))) {
        fail("SCHEMA_IN_USE", `O grant ${g._id} usa uma entidade que o novo schema deixa de fora.`);
      }
    }
  }
}

export const get = internalQuery({
  args: { clientId: v.id("clients") },
  handler: async (ctx, { clientId }) => await getAccessSchema(ctx, clientId),
});

/** A entidade é de um tipo aceito pela dimensão e está dentro da trava (se houver)? */
export async function entityFitsDimension(
  ctx: QueryCtx,
  entityId: Id<"entities">,
  def: { entityType: string; entityTypes?: string[]; within?: Id<"entities">[] },
): Promise<boolean> {
  const entity = await ctx.db.get("entities", entityId);
  if (!entity || !dimensionTypes(def).includes(entity.type)) return false;
  if (def.within === undefined) return true;
  for (const root of def.within) {
    if (await isSelfOrDescendant(ctx, entityId, root)) return true;
  }
  return false;
}
