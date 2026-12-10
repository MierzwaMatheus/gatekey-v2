import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import {
  internalMutation,
  internalQuery,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { getAccessSchema } from "./accessSchema";
import { recordAudit } from "./audit";
import { isSelfOrDescendant } from "./entities";
import { isExclusiveProfile } from "./lib/accessSchemaRules";
import { fail } from "./lib/errors";
import { actor } from "./lib/validators";
import { dimensionValue } from "./schema/access";

async function readVersion(ctx: QueryCtx, userId: Id<"users">, clientId: Id<"clients">) {
  return await ctx.db
    .query("grantVersions")
    .withIndex("by_user_client", (q) => q.eq("userId", userId).eq("clientId", clientId))
    .unique();
}

/** Sobe o `gv` do usuário no client. Chame em toda mudança que deve invalidar o token. */
export async function bumpGrantVersion(
  ctx: MutationCtx,
  userId: Id<"users">,
  clientId: Id<"clients">,
): Promise<number> {
  const row = await readVersion(ctx, userId, clientId);
  if (row) {
    const gv = row.gv + 1;
    await ctx.db.patch("grantVersions", row._id, { gv });
    return gv;
  }
  await ctx.db.insert("grantVersions", { userId, clientId, gv: 1 });
  return 1;
}

async function listGrants(ctx: QueryCtx, userId: Id<"users">, clientId: Id<"clients">) {
  return await ctx.db
    .query("grants")
    .withIndex("by_user_client", (q) => q.eq("userId", userId).eq("clientId", clientId))
    .collect();
}

const normalize = (xs: string[] | undefined) => [...new Set(xs ?? [])].sort();

function sameDimensions(a: Doc<"grants">["dimensions"], b: Doc<"grants">["dimensions"]) {
  if (a.length !== b.length) return false;
  return a.every((x) => b.some((y) => y.dimension === x.dimension && y.entityId === x.entityId));
}

export const grant = internalMutation({
  args: {
    actor,
    clientId: v.id("clients"),
    userId: v.id("users"),
    profile: v.string(),
    scopes: v.optional(v.array(v.string())),
    modifiers: v.optional(v.array(v.string())),
    dimensions: v.optional(v.array(dimensionValue)),
  },
  handler: async (ctx, args) => {
    const client = await ctx.db.get("clients", args.clientId);
    if (!client) fail("NOT_FOUND", "Client não existe.");
    if (!(await ctx.db.get("users", args.userId))) fail("NOT_FOUND", "Usuário não existe.");
    const schema = await getAccessSchema(ctx, args.clientId);
    if (!schema) fail("NO_ACCESS_SCHEMA", "O client ainda não tem accessSchema.");

    const profile = schema.profiles.find((p) => p.key === args.profile);
    if (!profile) fail("UNKNOWN_PROFILE", `Perfil "${args.profile}" não existe.`);

    const scopes = normalize(args.scopes);
    const scopeKeys = new Set(schema.scopes.map((s) => s.key));
    for (const s of scopes) {
      if (!scopeKeys.has(s)) fail("UNKNOWN_SCOPE", `Escopo "${s}" não existe.`);
    }
    const modifiers = normalize(args.modifiers);
    const modifierKeys = new Set(schema.modifiers.map((m) => m.key));
    for (const m of modifiers) {
      if (!modifierKeys.has(m)) fail("UNKNOWN_MODIFIER", `Modificador "${m}" não existe.`);
    }

    // Dimensões: exatamente as do perfil, uma entidade cada, do tipo e tenant certos.
    const dimensions = args.dimensions ?? [];
    const byDim = new Map<string, Id<"entities">>();
    for (const d of dimensions) {
      if (!profile.dimensions.includes(d.dimension) || byDim.has(d.dimension)) {
        fail("UNEXPECTED_DIMENSION", `Dimensão "${d.dimension}" não cabe no perfil.`);
      }
      byDim.set(d.dimension, d.entityId);
    }
    for (const dk of profile.dimensions) {
      if (!byDim.has(dk)) fail("MISSING_DIMENSION", `Falta a dimensão "${dk}".`);
    }
    for (const [dk, entityId] of byDim) {
      const def = schema.dimensions.find((x) => x.key === dk);
      const entity = await ctx.db.get("entities", entityId);
      if (
        !def ||
        !entity ||
        entity.tenantId !== client.tenantId ||
        entity.type !== def.entityType
      ) {
        fail("INVALID_DIMENSION_VALUE", `Entidade inválida para a dimensão "${dk}".`);
      }
      if (def.dependsOn !== undefined) {
        const parentEntity = byDim.get(def.dependsOn);
        if (!parentEntity || !(await isSelfOrDescendant(ctx, entityId, parentEntity))) {
          fail(
            "DEPENDENCY_MISMATCH",
            `A entidade de "${dk}" não está dentro da escolhida em "${def.dependsOn}".`,
          );
        }
      }
    }

    // Exclusividade e duplicata contra os grants que o usuário já tem.
    const existing = await listGrants(ctx, args.userId, args.clientId);
    const exclusive = isExclusiveProfile(profile);
    for (const g of existing) {
      const otherProfile = schema.profiles.find((p) => p.key === g.profile);
      const otherExclusive = otherProfile ? isExclusiveProfile(otherProfile) : false;
      if (g.profile === args.profile && sameDimensions(g.dimensions, dimensions)) {
        fail("DUPLICATE_GRANT", "O usuário já tem este grant.");
      }
      if (exclusive || otherExclusive) {
        fail("EXCLUSIVE_CONFLICT", "Perfil exclusivo não convive com outro grant no client.");
      }
    }

    const grantId = await ctx.db.insert("grants", {
      tenantId: client.tenantId,
      clientId: args.clientId,
      userId: args.userId,
      profile: args.profile,
      scopes,
      modifiers,
      dimensions,
    });
    const gv = await bumpGrantVersion(ctx, args.userId, args.clientId);
    await recordAudit(ctx, {
      actor: args.actor,
      action: "grant.created",
      target: { type: "grant", id: grantId },
      tenantId: client.tenantId,
      clientId: args.clientId,
      details: { userId: args.userId, profile: args.profile, scopes, modifiers, dimensions, gv },
    });
    return grantId;
  },
});

export const revoke = internalMutation({
  args: { actor, grantId: v.id("grants") },
  handler: async (ctx, { actor, grantId }) => {
    const g = await ctx.db.get("grants", grantId);
    if (!g) fail("NOT_FOUND", "Grant não existe.");
    await ctx.db.delete("grants", grantId);
    const gv = await bumpGrantVersion(ctx, g.userId, g.clientId);
    await recordAudit(ctx, {
      actor,
      action: "grant.revoked",
      target: { type: "grant", id: grantId },
      tenantId: g.tenantId,
      clientId: g.clientId,
      details: {
        userId: g.userId,
        profile: g.profile,
        scopes: g.scopes,
        modifiers: g.modifiers,
        dimensions: g.dimensions,
        gv,
      },
    });
    return gv;
  },
});

export const listForUserClient = internalQuery({
  args: { userId: v.id("users"), clientId: v.id("clients") },
  handler: async (ctx, { userId, clientId }) => await listGrants(ctx, userId, clientId),
});

export const getVersion = internalQuery({
  args: { userId: v.id("users"), clientId: v.id("clients") },
  handler: async (ctx, { userId, clientId }) => (await readVersion(ctx, userId, clientId))?.gv ?? 0,
});

/** Para mudanças fora dos grants que também devem renovar o token (bloqueio, perfil). */
export const bumpVersion = internalMutation({
  args: { userId: v.id("users"), clientId: v.id("clients") },
  handler: async (ctx, { userId, clientId }) => await bumpGrantVersion(ctx, userId, clientId),
});
