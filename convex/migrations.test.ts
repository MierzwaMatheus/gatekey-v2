// Importação de contas de apps que usavam login próprio (MY·SHORT, Tucano).
import { describe, expect, test } from "vitest";
import { api, internal } from "./_generated/api";
import { createAuthTest, extractEmailCode, sentEmails } from "../tests/auth/setup";

describe("migrations.createLegacyUser", () => {
  test("cria o usuário com o nome e não duplica quem já tem conta", async () => {
    const { root, client: t } = createAuthTest();
    const created = await root.mutation(internal.migrations.createLegacyUser, {
      email: "Nova@Exemplo.com",
      name: "Nova Pessoa",
    });
    expect(created.created).toBe(true);
    const again = await root.mutation(internal.migrations.createLegacyUser, {
      email: "nova@exemplo.com",
    });
    expect(again.created).toBe(true); // ainda sem e-mail verificado: é a mesma pendência
    expect(again.userId).toBe(created.userId);

    const s = await t.mutation(api.auth.signUpWithEmailPassword, {
      email: "ja@exemplo.com",
      password: "correct-horse-battery-staple-42!",
    });
    if (!s.success) throw new Error("signUp");
    const mail = (await sentEmails(root)).find((e) => e.to.includes("ja@exemplo.com"))!;
    await t.mutation(api.auth.completeSignUpWithEmailPassword, {
      emailCode: extractEmailCode(mail),
      browserSecret: s.browserSecret,
    });
    const existing = await root.mutation(internal.migrations.createLegacyUser, {
      email: "JA@exemplo.com",
    });
    expect(existing.created).toBe(false);
  });
});
