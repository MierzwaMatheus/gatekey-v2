// Convite para o tenant (#26): a pessoa aparece como convidada, o admin configura os
// acessos dela em todos os apps antes do aceite e, ao aceitar, tudo vale de uma vez.
import { describe, expect, test } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { createAuthTest, extractEmailCode, sentEmails, sessionIdentity } from "../tests/auth/setup";

const system = { type: "system" as const };
const PASSWORD = "correct-horse-battery-staple-42!";

async function signUp(
  t: ReturnType<typeof createAuthTest>["client"],
  root: ReturnType<typeof createAuthTest>["root"],
  email: string,
) {
  const s = await t.mutation(api.auth.signUpWithEmailPassword, { email, password: PASSWORD });
  if (!s.success) throw new Error("signUp");
  const mail = [...(await sentEmails(root))].reverse().find((e) => e.to.includes(email))!;
  const done = await t.mutation(api.auth.completeSignUpWithEmailPassword, {
    emailCode: extractEmailCode(mail),
    browserSecret: s.browserSecret,
  });
  if (done.status !== "complete") throw new Error("verify");
  return { userId: done.tokens.userId as Id<"users">, identity: sessionIdentity(done.tokens) };
}

async function setup() {
  const { root, client: t } = createAuthTest();
  const tenantId = await root.mutation(internal.tenants.create, {
    actor: system,
    slug: "mmlo",
    name: "mmlo",
  });
  const app = async (publicId: string, profiles: { key: string; dimensions: string[] }[]) => {
    const clientId = await root.mutation(internal.clients.create, {
      actor: system,
      tenantId,
      name: publicId,
      publicId,
      type: "public",
      redirectUris: [`https://${publicId}.test/cb`],
    });
    await root.mutation(internal.accessSchema.set, {
      actor: system,
      clientId,
      profiles,
      permissions: [{ key: "links:read" }, { key: "links:write" }],
      dimensions: [],
    });
    return clientId;
  };
  const short = await app("myshort", [{ key: "usuario", dimensions: [] }]);
  const tucano = await app("tucano", [
    { key: "root", dimensions: [] },
    { key: "usuario", dimensions: [] },
  ]);
  return { root, t, tenantId, short, tucano };
}

describe("convite para o tenant com acessos configurados antes do aceite", () => {
  test("convida, configura dois apps e ao aceitar libera tudo", async () => {
    const { root, t, tenantId, short, tucano } = await setup();
    const { inviteId, token, emailSent } = await root.action(internal.tenantInvites.send, {
      actor: system,
      tenantId,
      email: "Ana@MMLO.app",
    });
    expect(emailSent).toBe(true);
    const mail = (await sentEmails(root)).find((e) => e.to.includes("ana@mmlo.app"));
    expect(mail?.text ?? "").toContain(token);
    expect(mail?.html).toContain(">Aceitar convite<");
    expect(mail?.subject).toContain("mmlo");

    await root.mutation(internal.tenantInvites.setPendingAccess, {
      actor: system,
      inviteId,
      clientId: short,
      grants: [{ profile: "usuario", permissions: ["links:read"] }],
    });
    await root.mutation(internal.tenantInvites.setPendingAccess, {
      actor: system,
      inviteId,
      clientId: tucano,
      grants: [{ profile: "root" }],
    });
    await expect(
      root.mutation(internal.tenantInvites.setPendingAccess, {
        actor: system,
        inviteId,
        clientId: tucano,
        grants: [{ profile: "nao_existe" }],
      }),
    ).rejects.toThrow(/UNKNOWN_PROFILE/);

    const ana = await signUp(t, root, "ana@mmlo.app");
    const validate = (await sentEmails(root)).find(
      (e) => e.to.includes("ana@mmlo.app") && e.subject === "Confirme seu e-mail",
    );
    expect(validate?.html).toContain(">Confirmar e-mail<");
    await t.withIdentity(ana.identity).mutation(api.tenantInvites.accept, { token });

    const profiles = async (clientId: Id<"clients">) =>
      (await root.query(internal.grants.listForUserClient, { userId: ana.userId, clientId })).map(
        (g) => g.profile,
      );
    const shortGrants = await root.query(internal.grants.listForUserClient, {
      userId: ana.userId,
      clientId: short,
    });
    expect(shortGrants.map((g) => g.profile)).toEqual(["usuario"]);
    expect(shortGrants[0]?.permissions).toEqual(["links:read"]);
    expect(shortGrants[0]?.scopes).toBeUndefined();
    expect(await profiles(tucano)).toEqual(["root"]);
    const invite = await root.run((ctx) => ctx.db.get("tenantInvites", inviteId));
    expect(invite?.status).toBe("accepted");
  });

  test("quem ainda não tem nome fica com o do convite; quem já tem mantém o seu", async () => {
    const { root, t, tenantId } = await setup();
    const aceitar = async (email: string, antes?: string) => {
      const { token } = await root.action(internal.tenantInvites.send, {
        actor: system,
        tenantId,
        email,
        name: "Nome do Convite",
      });
      const p = await signUp(t, root, email);
      if (antes) {
        await root.mutation(internal.userProfiles.setMetadata, {
          actor: system,
          userId: p.userId,
          metadata: { name: antes, cargo: "gerente" },
        });
      }
      await t.withIdentity(p.identity).mutation(api.tenantInvites.accept, { token });
      const row = await root.run((ctx) =>
        ctx.db
          .query("userProfiles")
          .filter((q) => q.eq(q.field("userId"), p.userId))
          .unique(),
      );
      return row?.metadata;
    };
    expect(await aceitar("nova@mmlo.app")).toEqual({ name: "Nome do Convite" });
    expect(await aceitar("antiga@mmlo.app", "Meu Nome")).toEqual({
      name: "Meu Nome",
      cargo: "gerente",
    });
  });

  test("página do convite lista só os apps convidados que aceitam Google", async () => {
    const { root, t, tenantId, short, tucano } = await setup();
    await root.mutation(internal.clients.update, {
      actor: system,
      clientId: short,
      allowGoogleLogin: true,
    });
    const { inviteId, token } = await root.action(internal.tenantInvites.send, {
      actor: system,
      tenantId,
      email: "ana@mmlo.app",
    });
    const before = await t.query(api.tenantInvites.getByToken, { token });
    expect(before?.googleApps).toEqual([]);

    for (const clientId of [short, tucano]) {
      await root.mutation(internal.tenantInvites.setPendingAccess, {
        actor: system,
        inviteId,
        clientId,
        grants: [{ profile: "usuario" }],
      });
    }
    const after = await t.query(api.tenantInvites.getByToken, { token });
    expect(after?.googleApps).toEqual(["myshort"]);

    // Tenant que passa a exigir MFA desliga o Google em todos os apps dele.
    await root.run((ctx) => ctx.db.patch("tenants", tenantId, { mfaPolicy: "required" }));
    const required = await t.query(api.tenantInvites.getByToken, { token });
    expect(required?.googleApps).toEqual([]);
  });

  test("convite de outro e-mail não serve", async () => {
    const { root, t, tenantId } = await setup();
    const { token } = await root.action(internal.tenantInvites.send, {
      actor: system,
      tenantId,
      email: "ana@mmlo.app",
    });
    const bia = await signUp(t, root, "bia@mmlo.app");
    await expect(
      t.withIdentity(bia.identity).mutation(api.tenantInvites.accept, { token }),
    ).rejects.toThrow(/INVITE_EMAIL_MISMATCH/);
  });

  test("entrar num app do tenant com o e-mail convidado já aceita sozinho", async () => {
    const { root, t, tenantId, short } = await setup();
    const { inviteId } = await root.action(internal.tenantInvites.send, {
      actor: system,
      tenantId,
      email: "ana@mmlo.app",
    });
    await root.mutation(internal.tenantInvites.setPendingAccess, {
      actor: system,
      inviteId,
      clientId: short,
      grants: [{ profile: "usuario", permissions: ["links:read"] }],
    });
    const ana = await signUp(t, root, "ana@mmlo.app");
    const result = await root.mutation(internal.access.resolveAccess, {
      userId: ana.userId,
      clientId: short,
    });
    expect(result.status).toBe("allowed");
  });

  test("aceita pendingAppAccess legado (só com scopes/modifiers) convertendo em permissions", async () => {
    const { root, t, tenantId, short } = await setup();
    const { inviteId, token } = await root.action(internal.tenantInvites.send, {
      actor: system,
      tenantId,
      email: "legado@mmlo.app",
    });
    await root.run((ctx) =>
      ctx.db.insert("pendingAppAccess", {
        tenantId,
        inviteId,
        clientId: short,
        grants: [
          {
            profile: "usuario",
            scopes: ["links:read"],
            modifiers: ["links:write"],
            dimensions: [],
          },
        ],
      }),
    );
    const ana = await signUp(t, root, "legado@mmlo.app");
    await t.withIdentity(ana.identity).mutation(api.tenantInvites.accept, { token });
    const grants = await root.query(internal.grants.listForUserClient, {
      userId: ana.userId,
      clientId: short,
    });
    expect(grants).toHaveLength(1);
    expect(grants[0]?.permissions).toEqual(["links:read", "links:write"]);
  });

  test("não convida duas vezes o mesmo e-mail no tenant", async () => {
    const { root, tenantId } = await setup();
    await root.action(internal.tenantInvites.send, {
      actor: system,
      tenantId,
      email: "ana@mmlo.app",
    });
    await expect(
      root.action(internal.tenantInvites.send, { actor: system, tenantId, email: "ana@mmlo.app" }),
    ).rejects.toThrow(/DUPLICATE_INVITE/);
  });
});
