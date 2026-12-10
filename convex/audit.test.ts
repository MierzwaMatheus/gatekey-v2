import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { internal } from "./_generated/api";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const system = { type: "system" as const };

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

test("record grava ator, ação, alvo e detalhes; lista do mais novo ao mais velho", async () => {
  const t = convexTest(schema, modules);
  vi.setSystemTime(1_000);
  const tenantId = await t.mutation(internal.tenants.create, {
    actor: system,
    slug: "mmlo",
    name: "mmlo",
  });
  vi.setSystemTime(2_000);
  await t.mutation(internal.audit.record, {
    actor: system,
    action: "login.failed",
    target: { type: "email", id: "a@b.c" },
    tenantId,
    details: { ip: "1.2.3.4" },
  });
  const entries = await t.query(internal.audit.listByTenant, { tenantId });
  expect(entries.map((e) => [e.action, e.at])).toEqual([
    ["login.failed", 2_000],
    ["tenant.created", 1_000],
  ]);
  expect(entries[0]?.details).toEqual({ ip: "1.2.3.4" });
  expect(await t.query(internal.audit.listByTenant, { tenantId, limit: 1 })).toHaveLength(1);
});
