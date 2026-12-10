import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import { internal } from "./_generated/api";
import schema from "./schema";
import { isUserBlocked } from "./oidc/store";

const modules = import.meta.glob("./**/*.ts");
const system = { type: "system" as const };

async function setup() {
  const t = convexTest(schema, modules);
  const tenantId = await t.mutation(internal.tenants.create, {
    actor: system,
    slug: "mmlo",
    name: "mmlo",
  });
  const clientId = await t.mutation(internal.clients.create, {
    actor: system,
    tenantId,
    name: "Rubrica",
    publicId: "rubrica",
    type: "public",
    redirectUris: ["https://rubrica.test/cb"],
  });
  await t.mutation(internal.accessSchema.set, {
    actor: system,
    clientId,
    profiles: [
      { key: "root", dimensions: [], atLeastOne: true },
      { key: "editor", dimensions: [] },
    ],
    scopes: [],
    modifiers: [],
    dimensions: [],
  });
  const user = () => t.run((ctx) => ctx.db.insert("users", { createdAt: Date.now() }));
  const ana = await user();
  const bia = await user();
  for (const [u, profile] of [
    [ana, "root"],
    [bia, "editor"],
  ] as const) {
    await t.mutation(internal.grants.grant, { actor: system, clientId, userId: u, profile });
  }
  return { t, tenantId, clientId, ana, bia };
}

describe("suspender e reativar no app", () => {
  test("suspende sem apagar o acesso e reativa", async () => {
    const { t, clientId, bia } = await setup();
    await t.mutation(internal.suspension.suspend, { actor: system, clientId, userId: bia });
    expect(await t.run((ctx) => isUserBlocked(ctx, bia, undefined, clientId))).toBe(true);
    expect(
      await t.query(internal.grants.listForUserClient, { userId: bia, clientId }),
    ).toHaveLength(1);
    expect(await t.query(internal.suspension.isSuspended, { clientId, userId: bia })).toBe(true);

    await t.mutation(internal.suspension.reactivate, { actor: system, clientId, userId: bia });
    expect(await t.run((ctx) => isUserBlocked(ctx, bia, undefined, clientId))).toBe(false);
  });

  test("não suspende o último root", async () => {
    const { t, clientId, ana } = await setup();
    await expect(
      t.mutation(internal.suspension.suspend, { actor: system, clientId, userId: ana }),
    ).rejects.toThrow(/LAST_HOLDER/);
  });
});
