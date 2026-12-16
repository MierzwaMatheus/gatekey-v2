import { describe, expect, test } from "vitest";
import { api } from "../_generated/api";
import { createOidcTest, createVerifiedUser } from "../../tests/oidc/setup";

async function userWithMethod(
  harness: ReturnType<typeof createOidcTest>,
  method: "google" | "emailPassword",
) {
  const user = await createVerifiedUser(harness);
  await harness.root.run(async (ctx) => {
    await ctx.db.insert("superAdmins", { userId: user.userId });
    const state = await ctx.db
      .query("authSessionStates")
      .withIndex("by_sessionId", (q) => q.eq("sessionId", user.sessionId))
      .unique();
    await ctx.db.patch("authSessionStates", state!._id, {
      authMethod: method,
      mfaStatus: "not_required",
    });
  });
  return user;
}

describe("painel não aceita sessão do Google (#28)", () => {
  test("super admin com sessão do Google não administra", async () => {
    const harness = createOidcTest();
    const user = await userWithMethod(harness, "google");
    await expect(
      user.asUser.mutation(api.admin.tenants.create, { slug: "novo", name: "Novo" }),
    ).rejects.toThrow(/STRONG_LOGIN_REQUIRED/);
  });

  test("entrada do painel: esconde a administração e avisa que precisa de login forte", async () => {
    const harness = createOidcTest();
    const user = await userWithMethod(harness, "google");
    const me = await user.asUser.query(api.admin.tenants.me);
    expect(me).toMatchObject({ isSuperAdmin: false, strongLoginRequired: true });
    expect(await user.asUser.query(api.admin.tenants.list)).toEqual([]);
    expect(await user.asUser.query(api.admin.delegated.myManagedApps)).toEqual([]);
  });

  test("mesma conta com senha administra normalmente", async () => {
    const harness = createOidcTest();
    const user = await userWithMethod(harness, "emailPassword");
    const me = await user.asUser.query(api.admin.tenants.me);
    expect(me).toMatchObject({ isSuperAdmin: true, strongLoginRequired: false });
    await user.asUser.mutation(api.admin.tenants.create, { slug: "novo", name: "Novo" });
  });
});
