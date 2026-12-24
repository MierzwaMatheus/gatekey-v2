// Estado do preenchimento dos índices de apoio (`schema/lookup.ts`).
import type { Infer } from "convex/values";
import type { QueryCtx } from "../_generated/server";
import type { lookupKind } from "../schema/lookup";

export type LookupKind = Infer<typeof lookupKind>;

export async function lookupBackfillRow(ctx: Pick<QueryCtx, "db">, kind: LookupKind) {
  return await ctx.db
    .query("lookupBackfills")
    .withIndex("by_kind", (q) => q.eq("kind", kind))
    .unique();
}

/** O índice já cobre tudo o que existia antes dele? Se não, use a leitura antiga como reserva. */
export async function isLookupReady(ctx: Pick<QueryCtx, "db">, kind: LookupKind) {
  return (await lookupBackfillRow(ctx, kind))?.completedAt !== undefined;
}
