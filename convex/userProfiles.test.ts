import { convexTest } from "convex-test";
import { expect, test } from "vitest";
import { internal } from "./_generated/api";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const system = { type: "system" as const };

test("cria e substitui o metadata livre do usuário", async () => {
  const t = convexTest(schema, modules);
  const userId = await t.run((ctx) => ctx.db.insert("users", { createdAt: Date.now() }));
  expect(await t.query(internal.userProfiles.get, { userId })).toBeNull();

  await t.mutation(internal.userProfiles.setMetadata, {
    actor: system,
    userId,
    metadata: { empresa: { nome: "mmlo" }, nivel: 3 },
  });
  await t.mutation(internal.userProfiles.setMetadata, {
    actor: system,
    userId,
    metadata: { nivel: 4 },
  });
  const profile = await t.query(internal.userProfiles.get, { userId });
  expect(profile?.metadata).toEqual({ nivel: 4 });
  const rows = await t.run((ctx) => ctx.db.query("userProfiles").collect());
  expect(rows).toHaveLength(1);
});

test("usuário inexistente dá NOT_FOUND", async () => {
  const t = convexTest(schema, modules);
  const userId = await t.run(async (ctx) => {
    const id = await ctx.db.insert("users", { createdAt: Date.now() });
    await ctx.db.delete("users", id);
    return id;
  });
  await expect(
    t.mutation(internal.userProfiles.setMetadata, { actor: system, userId, metadata: {} }),
  ).rejects.toThrow(/NOT_FOUND/);
});
