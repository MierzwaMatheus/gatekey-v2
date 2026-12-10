import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { AUDIT_RETENTION_DEFAULT_DAYS } from "./lib/auditRetention";
import schema from "./schema";
import { modules } from "./test.setup";

const DAY = 86_400_000;
const NOW = Date.UTC(2027, 5, 1);
const system = { type: "system" as const };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

async function setup() {
  const t = convexTest(schema, modules);
  const tenantId = await t.mutation(internal.tenants.create, {
    actor: system,
    slug: "mmlo",
    name: "mmlo",
  });
  const otherTenant = await t.mutation(internal.tenants.create, {
    actor: system,
    slug: "outro",
    name: "outro",
  });
  const userId = await t.run((ctx) => ctx.db.insert("users", { createdAt: Date.now() }));
  return { t, tenantId, otherTenant, userId };
}

type Row = {
  tenantId?: Id<"tenants">;
  clientId?: Id<"clients">;
  action: string;
  at: number;
  actor?: { type: "system" } | { type: "user"; userId: Id<"users"> };
};

async function seed(t: Awaited<ReturnType<typeof setup>>["t"], rows: Row[]) {
  await t.run(async (ctx) => {
    for (const r of rows) {
      await ctx.db.insert("auditLog", {
        actor: r.actor ?? system,
        action: r.action,
        target: { type: "x", id: "1" },
        tenantId: r.tenantId,
        clientId: r.clientId,
        at: r.at,
      });
    }
  });
}

const page = (n: number, cursor: string | null = null) => ({ numItems: n, cursor });

describe("audit.search", () => {
  test("pagina por tenant, do mais novo ao mais velho, sem vazar outro tenant", async () => {
    const { t, tenantId, otherTenant } = await setup();
    await t.run(async (ctx) => {
      for (const e of await ctx.db.query("auditLog").collect()) await ctx.db.delete(e._id);
    });
    await seed(t, [
      { tenantId, action: "a", at: 1 },
      { tenantId, action: "b", at: 2 },
      { tenantId, action: "c", at: 3 },
      { tenantId: otherTenant, action: "z", at: 4 },
    ]);
    const first = await t.query(internal.audit.search, {
      tenantId,
      paginationOpts: page(2),
    });
    expect(first.page.map((e) => e.action)).toEqual(["c", "b"]);
    expect(first.isDone).toBe(false);
    const second = await t.query(internal.audit.search, {
      tenantId,
      paginationOpts: page(2, first.continueCursor),
    });
    expect(second.page.map((e) => e.action)).toEqual(["a"]);
    expect(second.isDone).toBe(true);
  });

  test("filtra por ação, ator, client e intervalo de datas", async () => {
    const { t, tenantId, userId } = await setup();
    const clientId = await t.mutation(internal.clients.create, {
      actor: system,
      tenantId,
      clientId: "web",
      name: "Web",
      type: "public",
      redirectUris: ["https://app.example.com/cb"],
    });
    await t.run(async (ctx) => {
      for (const e of await ctx.db.query("auditLog").collect()) await ctx.db.delete(e._id);
    });
    const user = { type: "user" as const, userId };
    await seed(t, [
      { tenantId, action: "grant.created", at: 10, actor: user, clientId },
      { tenantId, action: "grant.revoked", at: 20, actor: user },
      { tenantId, action: "grant.created", at: 30, clientId },
      { tenantId, action: "login.failed", at: 40 },
    ]);
    const run = async (extra: object) =>
      (
        await t.query(internal.audit.search, { tenantId, paginationOpts: page(50), ...extra })
      ).page.map((e) => e.at);

    expect(await run({ action: "grant.created" })).toEqual([30, 10]);
    expect(await run({ actor: user })).toEqual([20, 10]);
    expect(await run({ actor: system })).toEqual([40, 30]);
    expect(await run({ clientId })).toEqual([30, 10]);
    expect(await run({ from: 20, to: 30 })).toEqual([30, 20]);
    expect(await run({ from: 15, action: "grant.created", clientId })).toEqual([30]);
  });
});

describe("retenção do audit log", () => {
  test("padrão de 365 dias e configurável", async () => {
    const { t } = await setup();
    expect(AUDIT_RETENTION_DEFAULT_DAYS).toBe(365);
    expect(await t.query(internal.audit.getRetentionDays, {})).toBe(365);
    await t.mutation(internal.audit.setRetentionDays, { actor: system, days: 90 });
    expect(await t.query(internal.audit.getRetentionDays, {})).toBe(90);
    await t.mutation(internal.audit.setRetentionDays, { actor: system, days: 30 });
    expect(await t.query(internal.audit.getRetentionDays, {})).toBe(30);
  });

  test("recusa retenção inválida", async () => {
    const { t } = await setup();
    for (const days of [0, -1, 1.5]) {
      await expect(
        t.mutation(internal.audit.setRetentionDays, { actor: system, days }),
      ).rejects.toMatchObject({ data: { code: "INVALID_RETENTION" } });
    }
  });

  test("purgeExpired apaga só o vencido e registra a mudança de política", async () => {
    const { t, tenantId } = await setup();
    await t.run(async (ctx) => {
      for (const e of await ctx.db.query("auditLog").collect()) await ctx.db.delete(e._id);
    });
    await seed(t, [
      { tenantId, action: "velho", at: NOW - 366 * DAY },
      { tenantId, action: "limite", at: NOW - 364 * DAY },
      { tenantId, action: "novo", at: NOW - DAY },
    ]);
    const deleted = await t.mutation(internal.audit.purgeExpired, {});
    expect(deleted).toBe(1);
    const left = await t.run(async (ctx) =>
      (await ctx.db.query("auditLog").collect()).map((e) => e.action),
    );
    expect(left.sort()).toEqual(["limite", "novo"]);
  });

  test("apaga em lotes e se reagenda até acabar", async () => {
    const { t, tenantId } = await setup();
    await t.run(async (ctx) => {
      for (const e of await ctx.db.query("auditLog").collect()) await ctx.db.delete(e._id);
    });
    await seed(
      t,
      Array.from({ length: 5 }, (_, i) => ({ tenantId, action: "velho", at: NOW - 400 * DAY + i })),
    );
    expect(await t.mutation(internal.audit.purgeExpired, { batchSize: 2 })).toBe(2);
    const pending = await t.run(async (ctx) =>
      (await ctx.db.system.query("_scheduled_functions").collect()).filter(
        (f) => f.state.kind === "pending",
      ),
    );
    expect(pending).toHaveLength(1);
  });
});
