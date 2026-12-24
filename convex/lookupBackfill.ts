// Preenche os índices de apoio (`schema/lookup.ts`) com o que já existia antes deles.
// Em lotes, com o ponto de parada gravado: se cair no meio, rodar de novo continua dali.
//
//   npx convex run lookupBackfill:run                      # preenche (ou continua)
//   npx convex run lookupBackfill:status                   # situação de cada índice
//   npx convex run lookupBackfill:run '{"restart": true}'  # refaz do zero (conserto)
//
// Até um índice terminar, quem busca usa a leitura antiga como reserva.
import type { PaginationOptions, PaginationResult } from "convex/server";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import {
  internalAction,
  internalMutation,
  internalQuery,
  type MutationCtx,
} from "./_generated/server";
import { syncGrantEntities, syncPendingEntities } from "./lib/accessStore";
import { lookupBackfillRow, type LookupKind } from "./lib/lookupState";
import { syncEmailOwners } from "./lib/userEmails";
import { lookupKind } from "./schema/lookup";

const KINDS = [
  "verifiedEmails",
  "grants",
  "pendingAccess",
] as const satisfies readonly LookupKind[];
const DEFAULT_BATCH = 100;

type Step = { processed: number; isDone: boolean };

/** Lê uma página da tabela de origem e põe no índice o que falta. */
async function fillPage(ctx: MutationCtx, kind: LookupKind, opts: PaginationOptions) {
  const done = (r: PaginationResult<unknown>) => ({
    size: r.page.length,
    cursor: r.continueCursor,
    isDone: r.isDone,
  });
  switch (kind) {
    case "verifiedEmails": {
      const users = await ctx.db.query("users").paginate(opts);
      for (const user of users.page) await syncEmailOwners(ctx, user._id, { keepExtra: true });
      return done(users);
    }
    case "grants": {
      const grants = await ctx.db.query("grants").paginate(opts);
      for (const grant of grants.page) await syncGrantEntities(ctx, grant);
      return done(grants);
    }
    case "pendingAccess": {
      const pending = await ctx.db.query("pendingAppAccess").paginate(opts);
      for (const access of pending.page) await syncPendingEntities(ctx, access);
      return done(pending);
    }
  }
}

/** Um lote de um índice, a partir do ponto gravado. Depois de concluído, não faz nada. */
export const step = internalMutation({
  args: {
    kind: lookupKind,
    batchSize: v.optional(v.number()),
    restart: v.optional(v.boolean()),
  },
  handler: async (ctx, { kind, batchSize, restart }): Promise<Step> => {
    const row = await lookupBackfillRow(ctx, kind);
    if (row?.completedAt !== undefined && !restart) {
      return { processed: row.processed, isDone: true };
    }
    const from = row && !restart ? row : { cursor: null, processed: 0 };
    const opts = { cursor: from.cursor, numItems: batchSize ?? DEFAULT_BATCH };

    const page = await fillPage(ctx, kind, opts);

    const next = {
      kind,
      cursor: page.cursor,
      processed: from.processed + page.size,
      completedAt: page.isDone ? Date.now() : undefined,
    };
    if (row) await ctx.db.replace("lookupBackfills", row._id, next);
    else await ctx.db.insert("lookupBackfills", next);
    return { processed: next.processed, isDone: page.isDone };
  },
});

/** Entrada: preenche todos os índices, lote a lote. */
export const run = internalAction({
  args: { batchSize: v.optional(v.number()), restart: v.optional(v.boolean()) },
  handler: async (ctx, { batchSize, restart }): Promise<Record<string, number>> => {
    const report: Record<string, number> = {};
    for (const kind of KINDS) {
      let result: Step = await ctx.runMutation(internal.lookupBackfill.step, {
        kind,
        batchSize,
        restart,
      });
      while (!result.isDone) {
        result = await ctx.runMutation(internal.lookupBackfill.step, { kind, batchSize });
      }
      report[kind] = result.processed;
    }
    return report;
  },
});

type Status = { processed: number; completedAt: number | null };

export const status = internalQuery({
  args: {},
  handler: async (ctx) => {
    const out = {} as Record<(typeof KINDS)[number], Status>;
    for (const kind of KINDS) {
      const row = await lookupBackfillRow(ctx, kind);
      out[kind] = { processed: row?.processed ?? 0, completedAt: row?.completedAt ?? null };
    }
    return out;
  },
});
