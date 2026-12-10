import { describe, expect, test } from "vitest";
import { api, internal } from "../_generated/api";
import { createOidcTest, createVerifiedUser } from "../../tests/oidc/setup";

const system = { type: "system" as const };

async function setup() {
  const harness = createOidcTest();
  const root = await createVerifiedUser(harness, "root@mmlo.app");
  const ana = await createVerifiedUser(harness, "ana@mmlo.app");
  await harness.root.mutation(internal.tenants.addSuperAdmin, {
    actor: system,
    userId: root.userId,
  });
  return { harness, root, ana };
}

describe("super admins do GateKey (tela e MCP)", () => {
  test("super admin lista, adiciona pelo e-mail e remove", async () => {
    const { root, ana } = await setup();
    const list0 = await root.asUser.query(api.admin.superAdmins.list, {});
    expect(list0.map((s) => s.email)).toEqual(["root@mmlo.app"]);

    await root.asUser.mutation(api.admin.superAdmins.add, { email: " Ana@MMLO.app " });
    const list1 = await root.asUser.query(api.admin.superAdmins.list, {});
    expect(list1.map((s) => s.email).sort()).toEqual(["ana@mmlo.app", "root@mmlo.app"]);
    // Ana agora administra o GateKey todo.
    expect((await ana.asUser.query(api.admin.tenants.me, {})).isSuperAdmin).toBe(true);

    await root.asUser.mutation(api.admin.superAdmins.remove, { userId: ana.userId });
    expect((await ana.asUser.query(api.admin.tenants.me, {})).isSuperAdmin).toBe(false);
  });

  test("e-mail sem conta no GateKey é recusado", async () => {
    const { root } = await setup();
    await expect(
      root.asUser.mutation(api.admin.superAdmins.add, { email: "ninguem@mmlo.app" }),
    ).rejects.toThrow(/USER_NOT_FOUND/);
  });

  test("não remove o último super admin", async () => {
    const { root } = await setup();
    await expect(
      root.asUser.mutation(api.admin.superAdmins.remove, { userId: root.userId }),
    ).rejects.toThrow(/LAST_SUPER_ADMIN/);
  });

  test("quem não é super admin não vê nem mexe", async () => {
    const { ana } = await setup();
    await expect(ana.asUser.query(api.admin.superAdmins.list, {})).rejects.toThrow(/FORBIDDEN/);
    await expect(
      ana.asUser.mutation(api.admin.superAdmins.add, { email: "ana@mmlo.app" }),
    ).rejects.toThrow(/FORBIDDEN/);
  });
});
