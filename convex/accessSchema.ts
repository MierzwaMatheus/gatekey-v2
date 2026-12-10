import { v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import { internalMutation, internalQuery, type QueryCtx } from "./_generated/server";
import { recordAudit, withAuditOrigin } from "./audit";
import { getEntityType } from "./entities";
import { isExclusiveProfile, validateAccessSchema } from "./lib/accessSchemaRules";
import { fail } from "./lib/errors";
import { actor } from "./lib/validators";

export async function getAccessSchema(ctx: QueryCtx, clientId: Id<"clients">) {
  return await ctx.db
    .query("accessSchemas")
    .withIndex("by_client", (q) => q.eq("clientId", clientId))
    .unique();
}

const keyed = v.object({ key: v.string(), description: v.optional(v.string()) });

export const set = internalMutation({
  args: {
    actor,
    clientId: v.id("clients"),
    profiles: v.array(
      v.object({
        key: v.string(),
        name: v.optional(v.string()),
        description: v.optional(v.string()),
        dimensions: v.array(v.string()),
        /** Modificadores que este perfil aceita. Ausente = todos os do client. */
        modifiers: v.optional(v.array(v.string())),
      }),
    ),
    scopes: v.array(keyed),
    modifiers: v.array(keyed),
    dimensions: v.array(
      v.object({
        key: v.string(),
        name: v.optional(v.string()),
        entityType: v.string(),
        dependsOn: v.optional(v.string()),
      }),
    ),
    auditOrigin: v.optional(v.string()),
  },
  handler: async (ctx, { actor, auditOrigin, clientId, ...input }) => {
    const client = await ctx.db.get("clients", clientId);
    if (!client) fail("NOT_FOUND", "Client não existe.");

    validateAccessSchema(input);

    for (const d of input.dimensions) {
      if (!(await getEntityType(ctx, client.tenantId, d.entityType))) {
        fail("UNKNOWN_ENTITY_TYPE", `Dimensão "${d.key}": tipo "${d.entityType}" não existe.`);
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
      await ctx.db.patch("accessSchemas", current._id, { ...input, version });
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
  input: {
    profiles: { key: string; dimensions: string[]; modifiers?: string[] }[];
    scopes: { key: string }[];
    modifiers: { key: string }[];
  },
) {
  const profiles = new Map(input.profiles.map((p) => [p.key, p]));
  const scopes = new Set(input.scopes.map((s) => s.key));
  const modifiers = new Set(input.modifiers.map((m) => m.key));
  const grants = await ctx.db
    .query("grants")
    .withIndex("by_client_user", (q) => q.eq("clientId", clientId))
    .collect();
  for (const g of grants) {
    const p = profiles.get(g.profile);
    const sameDims =
      p !== undefined &&
      p.dimensions.length === g.dimensions.length &&
      g.dimensions.every((d) => p.dimensions.includes(d.dimension));
    if (
      !sameDims ||
      g.scopes.some((s) => !scopes.has(s)) ||
      g.modifiers.some((m) => !modifiers.has(m) || (p.modifiers && !p.modifiers.includes(m)))
    ) {
      fail("SCHEMA_IN_USE", `O grant ${g._id} usa algo que o novo schema remove ou muda.`);
    }
  }
}

export const get = internalQuery({
  args: { clientId: v.id("clients") },
  handler: async (ctx, { clientId }) => await getAccessSchema(ctx, clientId),
});
