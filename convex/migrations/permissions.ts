// Migração de escopos e modificadores para permissões (docs/plano-permissoes.md, decisão 6).
// Idempotente e em lotes: rodar de novo pula o que já está no formato novo.
//
//   npx convex run migrations/permissions:run '{"dryRun": true}'   # só conta
//   npx convex run migrations/permissions:run                      # grava
import { ConvexError, v, type Infer } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc } from "../_generated/dataModel";
import { internalAction, internalMutation, type MutationCtx } from "../_generated/server";
import { validateAccessSchema, type PermissionRule } from "../lib/accessSchemaRules";

const TABLES = [
  "accessSchemas",
  "grants",
  "invites",
  "pendingAppAccess",
  "notifications",
  "announcements",
] as const;
type Table = (typeof TABLES)[number];

const table = v.union(...TABLES.map((name) => v.literal(name)));

const batchResult = v.object({
  converted: v.number(),
  skipped: v.number(),
  errors: v.array(v.object({ id: v.string(), error: v.string() })),
  continueCursor: v.string(),
  isDone: v.boolean(),
});
type BatchResult = Infer<typeof batchResult>;
type TableReport = Pick<BatchResult, "converted" | "skipped" | "errors">;
export type MigrationReport = { dryRun: boolean } & Record<Table, TableReport>;

const DEFAULT_BATCH = 100;

function union(...lists: (string[] | undefined)[]): string[] {
  return [...new Set(lists.flatMap((l) => l ?? []))];
}

type AccessSchemaPatch = Pick<Doc<"accessSchemas">, "profiles" | "permissions">;

/**
 * Converte um accessSchema antigo. `null` = já está no formato novo.
 * - escopos e modificadores viram permissões com a mesma key (mesma key nos dois = uma só);
 *   descrição do escopo, senão a do modificador; `requires` vem do modificador.
 * - perfil: `defaultScopes` → `defaultPermissions`. Antes, escopo valia para qualquer perfil e
 *   `modifiers` só restringia modificadores; então o perfil com `modifiers` passa a aceitar os
 *   escopos do app mais esses modificadores, e o perfil sem `modifiers` aceita todas (ausente).
 */
export function convertAccessSchema(doc: Doc<"accessSchemas">): AccessSchemaPatch | null {
  const legacyProfile = doc.profiles.some(
    (p) => p.modifiers !== undefined || p.defaultScopes !== undefined,
  );
  if (
    doc.permissions !== undefined &&
    doc.scopes === undefined &&
    doc.modifiers === undefined &&
    !legacyProfile
  ) {
    return null;
  }

  const permissions: PermissionRule[] = (doc.permissions ?? []).map((p) => ({ ...p }));
  const byKey = new Map(permissions.map((p) => [p.key, p]));
  const add = (item: PermissionRule) => {
    const current = byKey.get(item.key);
    if (current === undefined) {
      const created: PermissionRule = { key: item.key };
      if (item.description !== undefined) created.description = item.description;
      if (item.requires !== undefined) created.requires = item.requires;
      permissions.push(created);
      byKey.set(item.key, created);
      return;
    }
    if (current.description === undefined && item.description !== undefined) {
      current.description = item.description;
    }
    if (current.requires === undefined && item.requires !== undefined) {
      current.requires = item.requires;
    }
  };
  for (const s of doc.scopes ?? []) add({ key: s.key, description: s.description });
  for (const m of doc.modifiers ?? []) add(m);

  const scopeKeys = (doc.scopes ?? []).map((s) => s.key);
  const profiles = doc.profiles.map((p) => {
    const { modifiers, defaultScopes, ...rest } = p;
    const out: Doc<"accessSchemas">["profiles"][number] = { ...rest };
    if (modifiers !== undefined) out.permissions = union(rest.permissions, scopeKeys, modifiers);
    if (defaultScopes !== undefined) {
      out.defaultPermissions = union(rest.defaultPermissions, defaultScopes);
    }
    return out;
  });
  return { permissions, profiles };
}

type GrantLike = { permissions?: string[]; scopes?: string[]; modifiers?: string[] };

/** Grant, convite ou linha de pedido pendente: `permissions = união(scopes, modifiers)`. */
function needsGrantConversion(g: GrantLike) {
  return g.permissions === undefined || g.scopes !== undefined || g.modifiers !== undefined;
}

function convertGrantLike<T extends GrantLike>(g: T): Omit<T, "scopes" | "modifiers"> {
  const { scopes, modifiers, ...rest } = g;
  return { ...rest, permissions: union(g.permissions, scopes, modifiers) };
}

function errorText(e: unknown): string {
  if (e instanceof ConvexError) {
    const data = e.data as { code?: string; message?: string };
    return `${data.code ?? "ERROR"}: ${data.message ?? ""}`;
  }
  return e instanceof Error ? e.message : String(e);
}

type Outcome = "converted" | "skipped" | { error: string };

async function migrateDoc(
  ctx: MutationCtx,
  name: Table,
  doc: Doc<Table>,
  dryRun: boolean,
): Promise<Outcome> {
  switch (name) {
    case "accessSchemas": {
      const d = doc as Doc<"accessSchemas">;
      const patch = convertAccessSchema(d);
      if (patch === null) return "skipped";
      try {
        validateAccessSchema({
          ...patch,
          permissions: patch.permissions ?? [],
          dimensions: d.dimensions,
        });
      } catch (e) {
        return { error: errorText(e) };
      }
      if (!dryRun) {
        await ctx.db.patch(d._id, {
          ...patch,
          scopes: undefined,
          modifiers: undefined,
          version: d.version + 1,
        });
      }
      return "converted";
    }
    case "grants":
    case "invites": {
      const d = doc as Doc<"grants"> | Doc<"invites">;
      if (!needsGrantConversion(d)) return "skipped";
      if (!dryRun) {
        await ctx.db.patch(d._id, {
          permissions: union(d.permissions, d.scopes, d.modifiers),
          scopes: undefined,
          modifiers: undefined,
        });
      }
      return "converted";
    }
    case "pendingAppAccess": {
      const d = doc as Doc<"pendingAppAccess">;
      if (!d.grants.some(needsGrantConversion)) return "skipped";
      if (!dryRun) await ctx.db.patch(d._id, { grants: d.grants.map(convertGrantLike) });
      return "converted";
    }
    case "notifications":
    case "announcements": {
      const d = doc as Doc<"notifications"> | Doc<"announcements">;
      const a = d.audience;
      if (a.kind !== "grants" || (a.permissions !== undefined && a.scopes === undefined)) {
        return "skipped";
      }
      if (!dryRun) {
        await ctx.db.patch(d._id, {
          audience: {
            kind: "grants",
            profiles: a.profiles,
            permissions: union(a.permissions, a.scopes),
          },
        });
      }
      return "converted";
    }
  }
}

/** Um lote de uma tabela. O cursor vem do lote anterior (null no primeiro). */
export const migrateBatch = internalMutation({
  args: {
    table,
    cursor: v.union(v.string(), v.null()),
    batchSize: v.optional(v.number()),
    dryRun: v.optional(v.boolean()),
  },
  returns: batchResult,
  handler: async (ctx, { table: name, cursor, batchSize, dryRun }): Promise<BatchResult> => {
    const page = await ctx.db
      .query(name)
      .paginate({ cursor, numItems: batchSize ?? DEFAULT_BATCH });
    const result: BatchResult = {
      converted: 0,
      skipped: 0,
      errors: [],
      continueCursor: page.continueCursor,
      isDone: page.isDone,
    };
    for (const doc of page.page) {
      const outcome = await migrateDoc(ctx, name, doc, dryRun ?? false);
      if (outcome === "converted") result.converted++;
      else if (outcome === "skipped") result.skipped++;
      else result.errors.push({ id: doc._id, error: outcome.error });
    }
    return result;
  },
});

/** Entrada: roda todas as tabelas, lote a lote, e devolve a contagem de cada uma. */
export const run = internalAction({
  args: { dryRun: v.optional(v.boolean()), batchSize: v.optional(v.number()) },
  handler: async (ctx, { dryRun, batchSize }): Promise<MigrationReport> => {
    const report = { dryRun: dryRun ?? false } as MigrationReport;
    for (const name of TABLES) {
      const total: TableReport = { converted: 0, skipped: 0, errors: [] };
      let cursor: string | null = null;
      for (;;) {
        const batch: BatchResult = await ctx.runMutation(
          internal.migrations.permissions.migrateBatch,
          { table: name, cursor, batchSize, dryRun },
        );
        total.converted += batch.converted;
        total.skipped += batch.skipped;
        total.errors.push(...batch.errors);
        if (batch.isDone) break;
        cursor = batch.continueCursor;
      }
      report[name] = total;
    }
    return report;
  },
});
