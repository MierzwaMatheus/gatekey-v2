// Único lugar que grava em `grants` e `pendingAppAccess`: mantém na mesma transação os índices por
// entidade (`grantEntities`, `pendingAccessEntities`), porque o Convex não indexa item de lista.
import type { WithoutSystemFields } from "convex/server";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";

type WithDimensions = { dimensions: { entityId: Id<"entities"> }[] };

const entitiesOf = (...items: WithDimensions[]) =>
  new Set(items.flatMap((i) => i.dimensions.map((d) => d.entityId)));

/** Deixa as linhas do grant iguais às entidades dele. Usada também no preenchimento. */
export async function syncGrantEntities(ctx: MutationCtx, grant: Doc<"grants">) {
  const missing = entitiesOf(grant);
  for (const row of await grantRows(ctx, grant._id)) {
    if (!missing.delete(row.entityId)) await ctx.db.delete("grantEntities", row._id);
  }
  await addGrantRows(ctx, grant, missing);
}

async function grantRows(ctx: MutationCtx, grantId: Id<"grants">) {
  return await ctx.db
    .query("grantEntities")
    .withIndex("by_grant", (q) => q.eq("grantId", grantId))
    .collect();
}

async function addGrantRows(
  ctx: MutationCtx,
  { _id: grantId, clientId, userId }: Pick<Doc<"grants">, "_id" | "clientId" | "userId">,
  entities: Iterable<Id<"entities">>,
) {
  for (const entityId of entities) {
    await ctx.db.insert("grantEntities", { clientId, entityId, userId, grantId });
  }
}

export async function insertGrant(
  ctx: MutationCtx,
  grant: WithoutSystemFields<Doc<"grants">>,
): Promise<Id<"grants">> {
  const grantId = await ctx.db.insert("grants", grant);
  await addGrantRows(ctx, { ...grant, _id: grantId }, entitiesOf(grant));
  return grantId;
}

export async function deleteGrant(ctx: MutationCtx, grantId: Id<"grants">) {
  for (const row of await grantRows(ctx, grantId)) await ctx.db.delete("grantEntities", row._id);
  await ctx.db.delete("grants", grantId);
}

async function pendingRows(ctx: MutationCtx, accessId: Id<"pendingAppAccess">) {
  return await ctx.db
    .query("pendingAccessEntities")
    .withIndex("by_access", (q) => q.eq("accessId", accessId))
    .collect();
}

/** O mesmo que `syncGrantEntities`, para os acessos guardados de um convidado. */
export async function syncPendingEntities(
  ctx: MutationCtx,
  access: Pick<Doc<"pendingAppAccess">, "_id" | "clientId" | "inviteId" | "grants">,
) {
  const missing = entitiesOf(...access.grants);
  for (const row of await pendingRows(ctx, access._id)) {
    if (!missing.delete(row.entityId)) await ctx.db.delete("pendingAccessEntities", row._id);
  }
  for (const entityId of missing) {
    await ctx.db.insert("pendingAccessEntities", {
      clientId: access.clientId,
      entityId,
      inviteId: access.inviteId,
      accessId: access._id,
    });
  }
}

export async function insertPendingAccess(
  ctx: MutationCtx,
  access: WithoutSystemFields<Doc<"pendingAppAccess">>,
) {
  const _id = await ctx.db.insert("pendingAppAccess", access);
  await syncPendingEntities(ctx, { ...access, _id });
}

export async function replacePendingGrants(
  ctx: MutationCtx,
  access: Doc<"pendingAppAccess">,
  grants: Doc<"pendingAppAccess">["grants"],
) {
  await ctx.db.patch("pendingAppAccess", access._id, { grants });
  await syncPendingEntities(ctx, { ...access, grants });
}

export async function deletePendingAccess(ctx: MutationCtx, accessId: Id<"pendingAppAccess">) {
  for (const row of await pendingRows(ctx, accessId)) {
    await ctx.db.delete("pendingAccessEntities", row._id);
  }
  await ctx.db.delete("pendingAppAccess", accessId);
}
