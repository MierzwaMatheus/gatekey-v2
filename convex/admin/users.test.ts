import { ConvexError } from "convex/values";
import { describe, expect, test } from "vitest";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import {
  createAuthTest,
  extractEmailCode,
  sentEmails,
  sessionIdentity,
} from "../../tests/auth/setup";

const PASSWORD = "correct-horse-battery-staple-42!";
const system = { type: "system" as const };

async function createVerifiedUser(
  t: ReturnType<typeof createAuthTest>["client"],
  root: ReturnType<typeof createAuthTest>["root"],
  email: string,
) {
  const signUp = await t.mutation(api.auth.signUpWithEmailPassword, { email, password: PASSWORD });
  if (!signUp.success) throw new Error(`signUp failed for ${email}`);
  const emails = await sentEmails(root);
  const matching = [...emails].reverse().find((e) => e.to.includes(email));
  if (!matching) throw new Error(`no verification email for ${email}`);
  const verified = await t.mutation(api.auth.completeSignUpWithEmailPassword, {
    emailCode: extractEmailCode(matching),
    browserSecret: signUp.browserSecret,
  });
  if (verified.status !== "complete") throw new Error(`verify failed for ${email}`);
  return {
    userId: verified.tokens.userId as Id<"users">,
    identity: sessionIdentity(verified.tokens),
  };
}

const errorCode = (err: unknown) =>
  err instanceof ConvexError ? (err.data as { code?: string })?.code : undefined;

async function setup() {
  const { root, client: t } = createAuthTest();
  const admin = await createVerifiedUser(t, root, "admin@mmlo.app");
  const ana = await createVerifiedUser(t, root, "ana@mmlo.app");
  const estranho = await createVerifiedUser(t, root, "estranho@mmlo.app");
  const tenantId = await root.mutation(internal.tenants.create, {
    actor: system,
    slug: "mmlo",
    name: "mmlo",
  });
  await root.mutation(internal.tenants.addMember, {
    actor: system,
    tenantId,
    userId: admin.userId,
    role: "admin",
  });
  const mk = async (name: string, publicId: string) =>
    await root.mutation(internal.clients.create, {
      actor: system,
      tenantId,
      name,
      publicId,
      type: "public",
      redirectUris: [`https://${publicId}.mmlo.app/callback`],
    });
  const short = await mk("MY·SHORT", "myshort");
  const tucano = await mk("Tucano", "tucano");
  await root.mutation(internal.accessSchema.set, {
    actor: system,
    clientId: short,
    profiles: [{ key: "usuario", name: "Usuário", dimensions: [] }],
    scopes: [],
    modifiers: [],
    dimensions: [],
  });
  await root.mutation(internal.accessSchema.set, {
    actor: system,
    clientId: tucano,
    profiles: [
      { key: "root", name: "Root", dimensions: [] },
      { key: "admin", name: "Admin", dimensions: [] },
    ],
    scopes: [],
    modifiers: [],
    dimensions: [],
  });
  await root.mutation(internal.grants.grant, {
    actor: system,
    clientId: short,
    userId: ana.userId,
    profile: "usuario",
  });
  return { root, t, admin, ana, estranho, tenantId, short, tucano };
}

describe("admin/users", () => {
  test("lista os usuários do tenant com quantos apps cada um acessa", async () => {
    const { t, admin, tenantId } = await setup();
    const rows = await t.withIdentity(admin.identity).query(api.admin.users.listByTenant, {
      tenantId,
    });
    const emails = rows.map((r) => r.email);
    expect(emails).toContain("ana@mmlo.app");
    expect(emails).toContain("admin@mmlo.app");
    expect(emails).not.toContain("estranho@mmlo.app");
    expect(rows.find((r) => r.email === "ana@mmlo.app")?.apps).toBe(1);
  });

  test("mostra o nome que a pessoa escolheu em Minha conta", async () => {
    const { t, admin, ana, tenantId } = await setup();
    await t.withIdentity(ana.identity).mutation(api.account.prefs.update, { name: "Ana Souza" });
    const rows = await t.withIdentity(admin.identity).query(api.admin.users.listByTenant, {
      tenantId,
    });
    expect(rows.find((r) => r.email === "ana@mmlo.app")?.name).toBe("Ana Souza");
  });

  test("painel do usuário traz todos os apps do tenant com schema e grants", async () => {
    const { t, admin, ana, tenantId } = await setup();
    const view = await t.withIdentity(admin.identity).query(api.admin.users.overview, {
      tenantId,
      userId: ana.userId,
    });
    expect(view.user.email).toBe("ana@mmlo.app");
    expect(view.apps.map((a) => a.client.clientId).sort()).toEqual(["myshort", "tucano"]);
    const short = view.apps.find((a) => a.client.clientId === "myshort")!;
    expect(short.grants.map((g) => g.profile)).toEqual(["usuario"]);
    expect(view.apps.find((a) => a.client.clientId === "tucano")!.schema?.profiles).toHaveLength(2);
  });

  test("não mostra usuário sem ligação com o tenant", async () => {
    const { t, admin, estranho, tenantId } = await setup();
    await expect(
      t.withIdentity(admin.identity).query(api.admin.users.overview, {
        tenantId,
        userId: estranho.userId,
      }),
    ).rejects.toSatisfy((e) => errorCode(e) === "NOT_FOUND");
  });

  test("define o acesso do usuário em outro app direto do painel", async () => {
    const { t, admin, ana, tenantId, tucano } = await setup();
    const asAdmin = t.withIdentity(admin.identity);
    await asAdmin.mutation(api.admin.users.setAppAccess, {
      clientId: tucano,
      userId: ana.userId,
      grants: [{ profile: "admin" }],
    });
    await asAdmin.mutation(api.admin.users.setAppAccess, {
      clientId: tucano,
      userId: ana.userId,
      grants: [{ profile: "root" }],
    });
    const view = await asAdmin.query(api.admin.users.overview, { tenantId, userId: ana.userId });
    expect(view.apps.find((a) => a.client._id === tucano)!.grants.map((g) => g.profile)).toEqual([
      "root",
    ]);
  });

  test("usuário comum não lista nem altera", async () => {
    const { t, ana, tenantId, tucano } = await setup();
    const asAna = t.withIdentity(ana.identity);
    await expect(asAna.query(api.admin.users.listByTenant, { tenantId })).rejects.toSatisfy(
      (e) => errorCode(e) === "FORBIDDEN",
    );
    await expect(
      asAna.mutation(api.admin.users.setAppAccess, {
        clientId: tucano,
        userId: ana.userId,
        grants: [{ profile: "root" }],
      }),
    ).rejects.toSatisfy((e) => errorCode(e) === "FORBIDDEN");
  });

  test("convida, configura o convidado em outro app e cancela o convite", async () => {
    const { t, root, admin, tenantId, tucano } = await setup();
    const asAdmin = t.withIdentity(admin.identity);
    const { inviteId, link } = await asAdmin.action(api.admin.users.invite, {
      tenantId,
      email: "nova@mmlo.app",
    });
    expect(link).toContain("/convite?token=");
    expect(
      (await asAdmin.query(api.admin.users.listInvites, { tenantId })).map((i) => i.email),
    ).toEqual(["nova@mmlo.app"]);
    await asAdmin.mutation(api.admin.users.setInviteAppAccess, {
      inviteId,
      clientId: tucano,
      grants: [{ profile: "admin" }],
    });
    const view = await asAdmin.query(api.admin.users.inviteOverview, { inviteId });
    expect(view.apps.find((a) => a.client._id === tucano)!.grants.map((g) => g.profile)).toEqual([
      "admin",
    ]);
    await asAdmin.mutation(api.admin.users.revokeInvite, { inviteId });
    expect(await asAdmin.query(api.admin.users.listInvites, { tenantId })).toEqual([]);
    void root;
  });

  test("manda o e-mail de redefinir senha para quem é do tenant", async () => {
    const { t, root, admin, ana, estranho, tenantId } = await setup();
    const asAdmin = t.withIdentity(admin.identity);
    const before = (await sentEmails(root)).length;
    await asAdmin.action(api.admin.users.sendPasswordReset, { tenantId, userId: ana.userId });
    const after = await sentEmails(root);
    expect(after.length).toBe(before + 1);
    expect(after.at(-1)!.to).toContain("ana@mmlo.app");
    // O link sozinho basta: leva a chave que normalmente fica no navegador que pediu.
    const mail = after.at(-1)!;
    const body = mail.text ?? mail.html ?? "";
    const secret = /#s=([^\s"'<&]+)/.exec(body)?.[1];
    expect(secret).toBeTruthy();
    const done = await t.mutation(api.auth.completePasswordRecovery, {
      emailCode: extractEmailCode(mail),
      browserSecret: decodeURIComponent(secret!),
      newPassword: "outra-senha-bem-comprida-123!",
    });
    expect(done.status).toBe("complete");
    await expect(
      asAdmin.action(api.admin.users.sendPasswordReset, { tenantId, userId: estranho.userId }),
    ).rejects.toThrow();
  });

  test("promove e rebaixa Admin do tenant (e bloqueia não-admin)", async () => {
    const { t, admin, ana, estranho, tenantId } = await setup();
    const asAdmin = t.withIdentity(admin.identity);
    const asAna = t.withIdentity(ana.identity);

    await expect(
      asAna.mutation(api.admin.users.setTenantRole, {
        tenantId,
        userId: ana.userId,
        role: "admin",
      }),
    ).rejects.toThrow();

    await asAdmin.mutation(api.admin.users.setTenantRole, {
      tenantId,
      userId: ana.userId,
      role: "admin",
    });
    const listAfterPromote = await asAdmin.query(api.admin.users.listByTenant, { tenantId });
    expect(listAfterPromote.find((u) => u.userId === ana.userId)?.role).toBe("admin");

    // Ana agora é admin do tenant e pode listar usuários
    expect(await asAna.query(api.admin.users.listByTenant, { tenantId })).toBeTruthy();

    await asAdmin.mutation(api.admin.users.setTenantRole, {
      tenantId,
      userId: ana.userId,
      role: "member",
    });
    const listAfterDemote = await asAdmin.query(api.admin.users.listByTenant, { tenantId });
    expect(listAfterDemote.find((u) => u.userId === ana.userId)?.role).toBe("member");

    await expect(
      asAdmin.mutation(api.admin.users.setTenantRole, {
        tenantId,
        userId: estranho.userId,
        role: "admin",
      }),
    ).rejects.toThrow();
  });
});
