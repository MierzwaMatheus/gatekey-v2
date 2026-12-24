// Busca de usuário pelo e-mail verificado: por índice, sem depender de quantos usuários existem.
import { describe, expect, test } from "vitest";
import { api, components, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { extractEmailCode, sentEmails } from "../../tests/auth/setup";
import { createOidcTest, createVerifiedUser, type OidcTestHarness } from "../../tests/oidc/setup";
import { findUserIdByEmail } from "./userEmails";

const PASSWORD = "correct-horse-battery-staple-42!";

const find = (h: OidcTestHarness, email: string, scanLimit?: number) =>
  h.root.run(async (ctx) => await findUserIdByEmail(ctx, email, { scanLimit }));

const owners = (h: OidcTestHarness) =>
  h.root.run(async (ctx) =>
    (await ctx.db.query("verifiedEmailOwners").collect()).map(({ email, userId }) => ({
      email,
      userId,
    })),
  );

/** Usuários sem e-mail na frente, para a pessoa ficar depois do limite da leitura antiga. */
const seedUsers = (h: OidcTestHarness, n: number) =>
  h.root.run(async (ctx) => {
    for (let i = 0; i < n; i++) await ctx.db.insert("users", { createdAt: 0 });
  });

/** Deixa a conta como era antes do índice existir. */
const forgetIndex = (h: OidcTestHarness) =>
  h.root.run(async (ctx) => {
    for (const r of await ctx.db.query("verifiedEmailOwners").collect()) {
      await ctx.db.delete("verifiedEmailOwners", r._id);
    }
  });

describe("findUserIdByEmail", () => {
  test("acha quem está depois do limite da leitura antiga", async () => {
    const h = createOidcTest();
    await seedUsers(h, 12);
    const ana = await createVerifiedUser(h, "Ana@mmlo.app", PASSWORD);
    expect(await find(h, " ANA@mmlo.app ", 5)).toBe(ana.userId);
    expect(await find(h, "ninguem@mmlo.app", 5)).toBeNull();
  });

  test("cadastro ainda não confirmado não é achado", async () => {
    const h = createOidcTest();
    await h.client.mutation(api.auth.signUpWithEmailPassword, {
      email: "ana@mmlo.app",
      password: PASSWORD,
    });
    expect(await owners(h)).toEqual([]);
    expect(await find(h, "ana@mmlo.app")).toBeNull();
  });

  test("troca de e-mail: só o novo passa a valer, e o antigo pode ser de outra pessoa", async () => {
    const h = createOidcTest();
    const ana = await createVerifiedUser(h, "ana@mmlo.app", PASSWORD);
    const change = await ana.asUser.mutation(api.auth.startChangeEmail, {
      newEmail: "Ana.Nova@mmlo.app",
      currentPassword: PASSWORD,
    });
    if (!change.success) throw new Error("startChangeEmail");
    expect(await find(h, "ana.nova@mmlo.app", 0)).toBeNull();
    const mail = (await sentEmails(h.root)).find((m) => m.to.includes("Ana.Nova@mmlo.app"))!;
    const done = await ana.asUser.mutation(api.auth.completeChangeEmail, {
      emailCode: extractEmailCode(mail),
      browserSecret: change.browserSecret,
    });
    expect(done.success).toBe(true);
    expect(await owners(h)).toEqual([{ email: "ana.nova@mmlo.app", userId: ana.userId }]);
    expect(await find(h, "ana.nova@mmlo.app", 0)).toBe(ana.userId);
    expect(await find(h, "ana@mmlo.app", 0)).toBeNull();

    const outra = await createVerifiedUser(h, "ana@mmlo.app", PASSWORD);
    expect(await find(h, "ana@mmlo.app", 0)).toBe(outra.userId);
  });

  test("linha do índice sem e-mail verificado por trás não dá acesso a ninguém", async () => {
    const h = createOidcTest();
    const [intruso] = await h.root.run(async (ctx) => {
      const id = await ctx.db.insert("users", { createdAt: 0 });
      await ctx.db.insert("verifiedEmailOwners", { email: "ana@mmlo.app", userId: id });
      return [id];
    });
    expect(await find(h, "ana@mmlo.app")).toBeNull();
    const ana = await createVerifiedUser(h, "ana@mmlo.app", PASSWORD);
    expect(ana.userId).not.toBe(intruso);
    expect(await find(h, "ana@mmlo.app", 0)).toBe(ana.userId);
  });

  test("conta apagada sai do índice", async () => {
    const h = createOidcTest();
    const ana = await createVerifiedUser(h, "ana@mmlo.app", PASSWORD);
    const { deleteAccount } = await import("../account/deletion");
    await h.root.run(async (ctx) => await deleteAccount(ctx, ana.userId));
    expect(await owners(h)).toEqual([]);
    expect(await find(h, "ana@mmlo.app")).toBeNull();
  });

  test("Google: liga pelo e-mail verificado mesmo depois do limite; desconectar mantém o da conta", async () => {
    const h = createOidcTest();
    await seedUsers(h, 12);
    const ana = await createVerifiedUser(h, "ana@mmlo.app", PASSWORD);
    await h.root.run(async (ctx) => {
      // Índice completo: a leitura antiga não participa.
      await ctx.db.insert("lookupBackfills", {
        kind: "verifiedEmails",
        cursor: null,
        processed: 0,
        completedAt: 1,
      });
    });
    const google = (sub: string, email: string) =>
      h.root.mutation(internal.users.createUserGoogle, {
        method: { name: "google", profile: { id: sub, email, emailVerified: true } },
      });
    expect(await google("g-ana", "Ana@mmlo.app")).toBe(ana.userId);
    const soGoogle: Id<"users"> = await google("g-beto", "beto@mmlo.app");
    expect(await find(h, "beto@mmlo.app")).toBe(soGoogle);

    await ana.asUser.mutation(api.account.google.disconnect, {});
    expect(await find(h, "ana@mmlo.app")).toBe(ana.userId);
  });

  test("conta importada é achada depois que o e-mail entra direto no componente", async () => {
    const h = createOidcTest();
    const { userId } = await h.root.mutation(internal.migrations.createLegacyUser, {
      email: "Nova@Exemplo.com",
    });
    expect(await find(h, "nova@exemplo.com")).toBeNull();
    expect(await owners(h)).toEqual([{ email: "nova@exemplo.com", userId }]);
    // O preenchimento no meio da importação não apaga a pista.
    await h.root.action(internal.lookupBackfill.run, {});
    expect(await owners(h)).toEqual([{ email: "nova@exemplo.com", userId }]);
  });
});

describe("preenchimento do índice de e-mails", () => {
  test("em lotes retomáveis; até concluir, a leitura antiga segue de reserva", async () => {
    const h = createOidcTest();
    const people = [];
    for (const n of ["ana", "beto", "caio", "duda", "eva"]) {
      people.push(await createVerifiedUser(h, `${n}@mmlo.app`, PASSWORD));
    }
    await forgetIndex(h);
    const eva = people[4]!;
    expect(await find(h, "eva@mmlo.app")).toBe(eva.userId);
    expect(await find(h, "eva@mmlo.app", 2)).toBeNull(); // o defeito de hoje

    const step = () =>
      h.root.mutation(internal.lookupBackfill.step, { kind: "verifiedEmails", batchSize: 2 });
    expect(await step()).toMatchObject({ processed: 2, isDone: false });
    expect(await owners(h)).toHaveLength(2);
    // Interrompido no meio: quem ainda não foi preenchido continua sendo achado.
    expect(await find(h, "eva@mmlo.app")).toBe(eva.userId);

    // Retoma de onde parou.
    expect(await step()).toMatchObject({ processed: 4, isDone: false });
    expect(await step()).toMatchObject({ processed: 5, isDone: true });
    expect(await owners(h)).toHaveLength(5);
    expect(await find(h, "eva@mmlo.app", 0)).toBe(eva.userId);

    // Concluído, rodar de novo não faz nada; `restart` refaz.
    expect(await step()).toMatchObject({ processed: 5, isDone: true });
    await forgetIndex(h);
    expect(await find(h, "eva@mmlo.app")).toBeNull();
    await h.root.action(internal.lookupBackfill.run, { restart: true });
    expect(await find(h, "eva@mmlo.app", 0)).toBe(eva.userId);
    const status = await h.root.query(internal.lookupBackfill.status, {});
    expect(status.verifiedEmails.completedAt).not.toBeNull();
  });

  test("lookupEmail do componente continua dono da verdade", async () => {
    const h = createOidcTest();
    const ana = await createVerifiedUser(h, "ana@mmlo.app", PASSWORD);
    await h.root.mutation(components.authEmail.verifiedEmails.deleteUser, { userId: ana.userId });
    expect(await find(h, "ana@mmlo.app")).toBeNull();
  });
});
