import { describe, expect, test } from "vitest";
import { api, components } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { sentEmails } from "../../tests/auth/setup";
import {
  createOidcTest,
  createTenantAndClient,
  createVerifiedUser,
  type OidcTestHarness,
} from "../../tests/oidc/setup";

const PASSWORD = "correct-horse-battery-staple-42!";

async function lastDeletionCode(harness: OidcTestHarness): Promise<string> {
  const emails = await sentEmails(harness.root);
  const mail = [...emails].reverse().find((e) => /excluir sua conta/i.test(e.subject ?? ""));
  if (!mail) throw new Error("e-mail de exclusão não enviado");
  const match = /\b(\d{6})\b/.exec(mail.text ?? "");
  if (!match?.[1]) throw new Error("código ausente no e-mail");
  return match[1];
}

async function countByUser(harness: OidcTestHarness, userId: Id<"users">) {
  return await harness.root.run(async (ctx) => ({
    user: await ctx.db.get("users", userId),
    states: (
      await ctx.db
        .query("authSessionStates")
        .withIndex("by_userId", (q) => q.eq("userId", userId))
        .collect()
    ).length,
    members: (
      await ctx.db
        .query("tenantMembers")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .collect()
    ).length,
    superAdmins: (
      await ctx.db
        .query("superAdmins")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .collect()
    ).length,
  }));
}

describe("Exclusão da própria conta (#29)", () => {
  test("e-mail diferente do da conta é recusado", async () => {
    const harness = createOidcTest();
    const ana = await createVerifiedUser(harness, "ana@mmlo.app", PASSWORD);
    await expect(
      ana.asUser.action(api.account.deletion.requestCode, { email: "outra@mmlo.app" }),
    ).rejects.toThrow(/EMAIL_MISMATCH/);
  });

  test("código certo apaga a conta; o e-mail pode criar conta nova depois", async () => {
    const harness = createOidcTest();
    const ana = await createVerifiedUser(harness, "ana@mmlo.app", PASSWORD);
    const { tenantId } = await createTenantAndClient(harness);
    await harness.root.run((ctx) =>
      ctx.db.insert("tenantMembers", { tenantId, userId: ana.userId, role: "admin" }),
    );

    await ana.asUser.action(api.account.deletion.requestCode, { email: " Ana@MMLO.app " });
    const code = await lastDeletionCode(harness);

    expect(
      await ana.asUser.mutation(api.account.deletion.confirm, {
        code: code === "000000" ? "111111" : "000000",
      }),
    ).toEqual({ status: "invalid", attemptsLeft: 4 });

    await ana.asUser.mutation(api.account.deletion.confirm, { code });

    expect(await countByUser(harness, ana.userId)).toEqual({
      user: null,
      states: 0,
      members: 0,
      superAdmins: 0,
    });

    const login = await harness.client.mutation(api.auth.signInWithEmailPassword, {
      email: "ana@mmlo.app",
      password: PASSWORD,
    });
    expect(login.status).toBe("error");

    // O mesmo e-mail cria uma conta nova, do zero.
    const again = await createVerifiedUser(harness, "ana@mmlo.app", PASSWORD);
    expect(again.userId).not.toBe(ana.userId);
  });

  test("auditoria fica, com a pessoa anônima", async () => {
    const harness = createOidcTest();
    const ana = await createVerifiedUser(harness, "ana@mmlo.app", PASSWORD);
    await harness.root.run(async (ctx) => {
      await ctx.db.insert("auditLog", {
        actor: { type: "system" },
        action: "invite.accepted",
        target: { type: "invite", id: "x" },
        at: Date.now(),
        details: { userId: ana.userId, email: "ana@mmlo.app" },
      });
    });

    await ana.asUser.action(api.account.deletion.requestCode, { email: "ana@mmlo.app" });
    await ana.asUser.mutation(api.account.deletion.confirm, {
      code: await lastDeletionCode(harness),
    });
    await harness.root.finishAllScheduledFunctions(() => {});

    const rows = await harness.root.run((ctx) => ctx.db.query("auditLog").collect());
    expect(rows.some((r) => r.action === "account.deleted")).toBe(true);
    expect(JSON.stringify(rows)).not.toContain("ana@mmlo.app");
  });

  test("o último super admin não se exclui", async () => {
    const harness = createOidcTest();
    const ana = await createVerifiedUser(harness, "ana@mmlo.app", PASSWORD);
    await harness.root.run((ctx) => ctx.db.insert("superAdmins", { userId: ana.userId }));
    await expect(
      ana.asUser.action(api.account.deletion.requestCode, { email: "ana@mmlo.app" }),
    ).rejects.toThrow(/LAST_SUPER_ADMIN/);

    const bia = await createVerifiedUser(harness, "bia@mmlo.app", PASSWORD);
    await harness.root.run((ctx) => ctx.db.insert("superAdmins", { userId: bia.userId }));
    await ana.asUser.action(api.account.deletion.requestCode, { email: "ana@mmlo.app" });
    await ana.asUser.mutation(api.account.deletion.confirm, {
      code: await lastDeletionCode(harness),
    });
    expect((await countByUser(harness, ana.userId)).user).toBeNull();
  });

  test("conta só com Google também se exclui pelo código no e-mail", async () => {
    const harness = createOidcTest();
    const gu = await createVerifiedUser(harness, "gu-senha@mmlo.app", PASSWORD);
    // Vira uma conta só-Google: sem e-mail no authEmail, com o Gmail ligado e sessão do Google.
    await harness.root.run(async (ctx) => {
      await ctx.runMutation(components.authEmail.verifiedEmails.deleteUser, {
        userId: gu.userId,
      });
      await ctx.db.insert("googleIdentities", {
        userId: gu.userId,
        sub: "sub-9",
        email: "gu@gmail.com",
        createdAt: Date.now(),
      });
      const state = await ctx.db
        .query("authSessionStates")
        .withIndex("by_sessionId", (q) => q.eq("sessionId", gu.sessionId))
        .unique();
      await ctx.db.patch("authSessionStates", state!._id, { authMethod: "google" });
    });

    await gu.asUser.action(api.account.deletion.requestCode, { email: "gu@gmail.com" });
    await gu.asUser.mutation(api.account.deletion.confirm, {
      code: await lastDeletionCode(harness),
    });
    const rows = await harness.root.run((ctx) => ctx.db.query("googleIdentities").collect());
    expect(rows).toHaveLength(0);
    expect((await countByUser(harness, gu.userId)).user).toBeNull();
  });

  test("cinco códigos errados invalidam o pedido", async () => {
    const harness = createOidcTest();
    const ana = await createVerifiedUser(harness, "ana@mmlo.app", PASSWORD);
    await ana.asUser.action(api.account.deletion.requestCode, { email: "ana@mmlo.app" });
    const code = await lastDeletionCode(harness);
    const wrong = code === "000000" ? "111111" : "000000";
    for (let i = 0; i < 4; i++) {
      expect(await ana.asUser.mutation(api.account.deletion.confirm, { code: wrong })).toEqual({
        status: "invalid",
        attemptsLeft: 4 - i,
      });
    }
    expect(await ana.asUser.mutation(api.account.deletion.confirm, { code: wrong })).toEqual({
      status: "too_many_attempts",
    });
    await expect(ana.asUser.mutation(api.account.deletion.confirm, { code })).rejects.toThrow(
      /CODE_EXPIRED/,
    );
  });
});
