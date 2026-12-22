import { ConvexError } from "convex/values";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import { createAuthTest } from "../../tests/auth/setup";
import { PASSWORD, registerUser, signIn } from "../../tests/mfa/setup";

const EMAIL = "ana@mmlo.app";
const MIN = 60_000;

async function codeOf(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise;
    return undefined;
  } catch (err) {
    if (err instanceof ConvexError) return (err.data as { code?: string }).code;
    throw err;
  }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
});
afterEach(() => {
  vi.useRealTimers();
});

async function setup() {
  const test = createAuthTest();
  const userId = await registerUser(test, EMAIL);
  const session = await signIn(test.client, EMAIL);
  return { ...test, userId, ...session };
}

describe("sessão temporária", () => {
  test("marca a sessão atual e mostra até quando vale", async () => {
    const { as } = await setup();
    const now = Date.now();
    const { temporaryUntil } = await as.mutation(api.account.temporary.start, { minutes: 60 });
    expect(temporaryUntil).toBeGreaterThanOrEqual(now + 60 * MIN);
    expect(temporaryUntil).toBeLessThan(now + 60 * MIN + 1000);
    expect(await as.query(api.auth.getCurrentSession, {})).toMatchObject({ temporaryUntil });
    const list = await as.query(api.account.sessions.list, {});
    expect(list.find((s) => s.isCurrent)).toMatchObject({ temporaryUntil });
  });

  test("não aceita duração fora da lista nem mudar o prazo de novo", async () => {
    const { as } = await setup();
    expect(await codeOf(as.mutation(api.account.temporary.start, { minutes: 999 }))).toBe(
      "INVALID_DURATION",
    );
    await as.mutation(api.account.temporary.start, { minutes: 15 });
    expect(await codeOf(as.mutation(api.account.temporary.start, { minutes: 480 }))).toBe(
      "TEMPORARY_SESSION",
    );
  });

  test("vencida, a sessão para de valer mesmo antes do job", async () => {
    const { as } = await setup();
    await as.mutation(api.account.temporary.start, { minutes: 15 });
    vi.setSystemTime(Date.now() + 15 * MIN + 1000);
    expect(await as.query(api.auth.getCurrentSession, {})).toBeNull();
    expect(await codeOf(as.query(api.account.sessions.list, {}))).toBe("UNAUTHENTICATED");
  });

  test("o job encerra a sessão no prazo, e só nele", async () => {
    const { as, client, sessionId } = await setup();
    const other = await signIn(client, EMAIL);
    await as.mutation(api.account.temporary.start, { minutes: 15 });
    await client.mutation(internal.account.temporary.expire, { sessionId });
    expect(await as.query(api.auth.getCurrentSession, {})).not.toBeNull();

    vi.setSystemTime(Date.now() + 15 * MIN + 1000);
    await client.mutation(internal.account.temporary.expire, { sessionId });
    expect(await as.query(api.auth.isAuthenticated, {})).toBe(false);
    const rest = await other.as.query(api.account.sessions.list, {});
    expect(rest.map((s) => s.sessionId)).not.toContain(sessionId);
  });

  test("bloqueia a segurança da conta", async () => {
    const { as } = await setup();
    await as.mutation(api.account.temporary.start, { minutes: 60 });
    const blocked = [
      () =>
        as.mutation(api.auth.changePassword, {
          currentPassword: PASSWORD,
          newPassword: "outra-senha-bem-longa-91!",
        }),
      () =>
        as.mutation(api.auth.startChangeEmail, {
          currentPassword: PASSWORD,
          newEmail: "outra@mmlo.app",
        }),
      () => as.mutation(api.auth.startPasskeyRegistration, {}),
      () => as.mutation(api.auth.removePasskey, { passkeyId: "x" }),
      () => as.action(api.mfa.startTotpEnrollment, {}),
      () => as.action(api.mfa.regenerateBackupCodes, {}),
      () => as.action(api.mfa.disableTotp, { code: "000000" }),
      () => as.mutation(api.account.google.disconnect, {}),
      () => as.mutation(api.account.google.allowConnect, {}),
      () => as.action(api.account.deletion.requestCode, { email: EMAIL }),
      () => as.mutation(api.account.deletion.confirm, { code: "000000" }),
      () => as.action(api.mcp.createApiKey, { name: "x" }),
      () => as.action(api.mcp.authorize, { requestId: "x", approve: true }),
    ];
    for (const call of blocked) expect(await codeOf(call())).toBe("TEMPORARY_SESSION");
  });

  test("bloqueia promover administrador e gerar chave, mas deixa o resto do painel", async () => {
    const { as, client, root, userId } = await setup();
    await root.run(async (ctx) => {
      await ctx.db.insert("superAdmins", { userId });
    });
    const other = await registerUser({ root, client }, "bia@mmlo.app");
    const tenantId = await as.mutation(api.admin.tenants.create, { slug: "acme", name: "Acme" });
    await root.run(async (ctx) => {
      await ctx.db.insert("tenantMembers", {
        tenantId,
        userId: other,
        role: "member",
      });
    });
    const app = {
      tenantId,
      name: "App",
      redirectUris: ["https://app.example.com/callback"],
    };
    const { id: clientId } = await as.action(api.admin.clients.create, {
      ...app,
      publicId: "app-um",
      type: "public",
    });
    const profile = { key: "gestor", name: "Gestor", dimensions: [], permissions: [] };
    await as.mutation(api.admin.accessSchema.set, {
      clientId,
      permissions: [],
      dimensions: [],
      profiles: [
        { ...profile, managesUsers: true },
        { ...profile, key: "leitor", name: "Leitor" },
      ],
    } as never);

    await as.mutation(api.account.temporary.start, { minutes: 60 });
    const grant = (p: string) => ({ profile: p, dimensions: [] });
    const blocked = [
      () => as.mutation(api.admin.superAdmins.add, { email: "bia@mmlo.app" }),
      () => as.mutation(api.admin.users.setTenantRole, { tenantId, userId: other, role: "admin" }),
      () =>
        as.action(api.admin.clients.create, { ...app, publicId: "app-dois", type: "confidential" }),
      () => as.action(api.admin.clients.rotateServerSecret, { clientId }),
      () => as.action(api.admin.clients.rotateSecret, { clientId }),
      () =>
        as.mutation(api.admin.users.setAppAccess, {
          clientId,
          userId: other,
          grants: [grant("gestor")],
        } as never),
      () => as.mutation(api.admin.clients.update, { clientId, defaultProfile: "gestor" }),
      () =>
        as.mutation(api.admin.accessSchema.set, {
          clientId,
          permissions: [],
          dimensions: [],
          profiles: [
            { ...profile, managesUsers: true },
            { ...profile, key: "leitor", name: "Leitor", managesUsers: true },
          ],
        } as never),
    ];
    for (const call of blocked) expect(await codeOf(call())).toBe("TEMPORARY_SESSION");

    await as.mutation(api.admin.users.setAppAccess, {
      clientId,
      userId: other,
      grants: [grant("leitor")],
    } as never);
    await as.mutation(api.admin.tenants.update, { tenantId, name: "Acme 2" });
  });
});
