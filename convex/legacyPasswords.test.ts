// Senhas trazidas do Supabase (bcrypt): valem no login e viram argon2id no primeiro acesso.
import { hashSync } from "bcryptjs";
import { describe, expect, test } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { createAuthTest, extractEmailCode, sentEmails, sessionIdentity } from "../tests/auth/setup";

const SIGN_UP_PASSWORD = "correct-horse-battery-staple-42!";
const EMAIL = "heitor@oficina.test";

async function importedAccount(oldPassword: string) {
  const { root, client: t } = createAuthTest();
  const signUp = await t.mutation(api.auth.signUpWithEmailPassword, {
    email: EMAIL,
    password: SIGN_UP_PASSWORD,
  });
  if (!signUp.success) throw new Error("signUp failed");
  const done = await t.mutation(api.auth.completeSignUpWithEmailPassword, {
    emailCode: extractEmailCode((await sentEmails(root))[0]!),
    browserSecret: signUp.browserSecret,
  });
  if (done.status !== "complete") throw new Error("verify failed");
  const userId = done.tokens.userId as Id<"users">;
  await root.run((ctx) =>
    ctx.db.insert("legacyImports", { email: EMAIL, userId, source: "samurai", importedAt: 1 }),
  );
  // O Supabase grava com o prefixo `$2a$`.
  const hash = hashSync(oldPassword, 4).replace(/^\$2b\$/, "$2a$");
  await root.mutation(internal.legacyPasswords.importBcrypt, { userId, hash });
  const signIn = (password: string) =>
    t.mutation(api.auth.signInWithEmailPassword, { email: EMAIL, password });
  const stored = () => root.run((ctx) => ctx.db.query("legacyPasswords").collect());
  return { root, t, userId, hash, signIn, stored };
}

describe("senha bcrypt importada", () => {
  test("entra com a senha antiga, regrava e continua valendo", async () => {
    const { signIn, stored } = await importedAccount("Oficina-Antiga-77");
    expect((await signIn("Oficina-Antiga-77")).status).toBe("complete");
    expect(await stored()).toHaveLength(0);
    expect((await signIn("Oficina-Antiga-77")).status).toBe("complete");
  });

  test("recusa senha errada e não apaga a importada", async () => {
    const { signIn, stored } = await importedAccount("Oficina-Antiga-77");
    expect(await signIn("Oficina-Errada-77")).toEqual({
      status: "error",
      userError: { error: "INVALID_CREDENTIALS" },
    });
    expect(await stored()).toHaveLength(1);
  });

  test("a senha anterior à importação deixa de valer", async () => {
    const { signIn } = await importedAccount("Oficina-Antiga-77");
    expect((await signIn(SIGN_UP_PASSWORD)).status).toBe("error");
  });

  test.each(["abc123", "password123"])(
    "senha que o GateKey não aceita como nova (%s) entra sempre, sem regravar",
    async (password) => {
      const { signIn, stored } = await importedAccount(password);
      expect((await signIn(password)).status).toBe("complete");
      expect((await signIn(password)).status).toBe("complete");
      expect(await stored()).toHaveLength(1);
    },
  );

  test("tentativas seguidas são barradas, mesmo com a senha certa no fim", async () => {
    const { signIn } = await importedAccount("abc123");
    for (let i = 0; i < 5; i++) await signIn("errada");
    expect(await signIn("abc123")).toMatchObject({
      status: "error",
      userError: { error: "RATE_LIMITED" },
    });
  });

  test("trocar a senha derruba a importada", async () => {
    const { t, signIn, stored } = await importedAccount("abc123");
    const session = await signIn("abc123");
    if (session.status !== "complete") throw new Error("signIn failed");
    const changed = await t
      .withIdentity(sessionIdentity(session.tokens))
      .mutation(api.auth.changePassword, {
        currentPassword: "abc123",
        newPassword: "Nova-Senha-Forte-88",
      });
    expect(changed.success).toBe(true);
    expect(await stored()).toHaveLength(0);
    expect((await signIn("abc123")).status).toBe("error");
    expect((await signIn("Nova-Senha-Forte-88")).status).toBe("complete");
  });

  test("só importa em conta criada pela importação e só hash bcrypt", async () => {
    const { root, userId, hash } = await importedAccount("Oficina-Antiga-77");
    await expect(
      root.mutation(internal.legacyPasswords.importBcrypt, { userId, hash: "$argon2id$x" }),
    ).rejects.toThrow();
    const other = await root.run((ctx) => ctx.db.insert("users", { createdAt: 1 }));
    await expect(
      root.mutation(internal.legacyPasswords.importBcrypt, { userId: other, hash }),
    ).rejects.toThrow();
  });
});
