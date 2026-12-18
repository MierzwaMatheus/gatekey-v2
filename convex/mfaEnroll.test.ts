import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import { createAuthTest } from "../tests/auth/setup";
import {
  currentCode,
  MFA_TEST_KEY,
  registerUser,
  signIn,
  SYSTEM,
  type AuthTest,
} from "../tests/mfa/setup";

const T0 = Date.UTC(2027, 0, 1, 12, 0, 0);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(T0);
  vi.stubEnv("GATEKEY_MFA_ENCRYPTION_KEY", MFA_TEST_KEY);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

const code = (c: string) => ({ data: expect.objectContaining({ code: c }) });

async function auditActions(test: AuthTest) {
  return await test.root.run(async (ctx) =>
    (await ctx.db.query("auditLog").collect()).map((e) => e.action),
  );
}

describe("cadastro do TOTP", () => {
  test("inicia com segredo e otpauth URI; confirma com código e recebe 10 backup codes", async () => {
    const test = createAuthTest();
    const userId = await registerUser(test, "ana@mmlo.app");
    const { as } = await signIn(test.client, "ana@mmlo.app");

    const started = await as.action(api.mfa.startTotpEnrollment, {});
    expect(started.secret).toMatch(/^[A-Z2-7]{32}$/);
    expect(started.otpauthUri).toContain("otpauth://totp/GateKey:ana%40mmlo.app?");
    expect(started.otpauthUri).toContain(`secret=${started.secret}`);
    expect(started.expiresAt).toBe(T0 + 10 * 60_000);

    // Ainda não está ativo: login não pede MFA.
    expect(await as.query(api.mfa.status, {})).toMatchObject({
      policy: "optional",
      totpEnabled: false,
      backupCodesRemaining: 0,
    });

    // Segredo em repouso só cifrado.
    const row = await test.root.run(async (ctx) => await ctx.db.query("mfaTotp").unique());
    expect(row?.status).toBe("pending");
    expect(JSON.stringify(row)).not.toContain(started.secret);

    await expect(
      as.action(api.mfa.confirmTotpEnrollment, {
        code: await currentCode(started.secret, 5),
      }),
    ).rejects.toMatchObject(code("MFA_INVALID_CODE"));

    const confirmed = await as.action(api.mfa.confirmTotpEnrollment, {
      code: await currentCode(started.secret),
    });
    expect(confirmed.backupCodes).toHaveLength(10);
    expect(await as.query(api.mfa.status, {})).toMatchObject({
      totpEnabled: true,
      backupCodesRemaining: 10,
    });

    // Backup codes guardados só como hash.
    const stored = await test.root.run(
      async (ctx) => await ctx.db.query("mfaBackupCodes").collect(),
    );
    expect(stored).toHaveLength(10);
    for (const c of confirmed.backupCodes) expect(JSON.stringify(stored)).not.toContain(c);

    const audit = await test.root.run(async (ctx) =>
      (await ctx.db.query("auditLog").collect()).find((e) => e.action === "mfa.totp_enrolled"),
    );
    expect(audit).toMatchObject({
      actor: { type: "user", userId },
      target: { type: "user", id: userId },
    });
    expect(JSON.stringify(audit)).not.toContain(started.secret);

    // Próximo login por senha cai no desafio.
    const next = await signIn(test.client, "ana@mmlo.app");
    expect(await next.as.query(api.auth.getCurrentSession)).toMatchObject({
      mfaStatus: "pending",
    });
  });

  test("sessão em 'precisa cadastrar MFA' cadastra e fica verificada", async () => {
    const test = createAuthTest();
    const userId = await registerUser(test, "bia@mmlo.app");
    await test.root.mutation(internal.authSession.setUserMfaRequired, { userId, required: true });
    const { as } = await signIn(test.client, "bia@mmlo.app");
    expect(await as.query(api.auth.isFullyAuthenticated)).toBe(false);
    expect(await as.query(api.mfa.status, {})).toMatchObject({
      policy: "required",
      sessionMfaStatus: "enroll_required",
    });

    const started = await as.action(api.mfa.startTotpEnrollment, {});
    await as.action(api.mfa.confirmTotpEnrollment, { code: await currentCode(started.secret) });

    expect(await as.query(api.auth.getCurrentSession)).toMatchObject({ mfaStatus: "verified" });
    expect(await as.query(api.auth.isFullyAuthenticated)).toBe(true);
  });

  test("recusa sem login, com política desligada, já ativo ou com desafio pendente", async () => {
    const test = createAuthTest();
    await expect(test.client.action(api.mfa.startTotpEnrollment, {})).rejects.toMatchObject(
      code("NOT_LOGGED_IN"),
    );

    const userId = await registerUser(test, "caio@mmlo.app");
    const off = await test.root.mutation(internal.tenants.create, {
      actor: SYSTEM,
      slug: "livre",
      name: "Livre",
      mfaPolicy: "off",
    });
    await test.root.mutation(internal.tenants.addMember, {
      actor: SYSTEM,
      tenantId: off,
      userId,
      role: "member",
    });
    const offSession = await signIn(test.client, "caio@mmlo.app");
    await expect(offSession.as.action(api.mfa.startTotpEnrollment, {})).rejects.toMatchObject(
      code("MFA_DISABLED"),
    );

    await registerUser(test, "duda@mmlo.app");
    const first = await signIn(test.client, "duda@mmlo.app");
    const started = await first.as.action(api.mfa.startTotpEnrollment, {});
    await first.as.action(api.mfa.confirmTotpEnrollment, {
      code: await currentCode(started.secret),
    });
    await expect(first.as.action(api.mfa.startTotpEnrollment, {})).rejects.toMatchObject(
      code("MFA_ALREADY_ENABLED"),
    );

    const pending = await signIn(test.client, "duda@mmlo.app");
    await expect(pending.as.action(api.mfa.startTotpEnrollment, {})).rejects.toMatchObject(
      code("MFA_PENDING"),
    );
  });

  test("cadastro iniciado vence em 10 minutos; recomeçar troca o segredo", async () => {
    const test = createAuthTest();
    await registerUser(test, "eva@mmlo.app");
    const { as } = await signIn(test.client, "eva@mmlo.app");

    await expect(
      as.action(api.mfa.confirmTotpEnrollment, { code: "123456" }),
    ).rejects.toMatchObject(code("MFA_NO_ENROLLMENT"));

    const first = await as.action(api.mfa.startTotpEnrollment, {});
    vi.setSystemTime(T0 + 10 * 60_000 + 1);
    await expect(
      as.action(api.mfa.confirmTotpEnrollment, { code: await currentCode(first.secret) }),
    ).rejects.toMatchObject(code("MFA_ENROLLMENT_EXPIRED"));

    const second = await as.action(api.mfa.startTotpEnrollment, {});
    expect(second.secret).not.toBe(first.secret);
    await expect(
      as.action(api.mfa.confirmTotpEnrollment, { code: await currentCode(first.secret) }),
    ).rejects.toMatchObject(code("MFA_INVALID_CODE"));
    await as.action(api.mfa.confirmTotpEnrollment, { code: await currentCode(second.secret) });
    expect(await auditActions(test)).toContain("mfa.totp_enrolled");
  });

  test("app que exige MFA (#30) libera o cadastro mesmo com a política da pessoa desligada", async () => {
    const test = createAuthTest();
    const userId = await registerUser(test, "eva@mmlo.app");
    const off = await test.root.mutation(internal.tenants.create, {
      actor: SYSTEM,
      slug: "livre",
      name: "Livre",
      mfaPolicy: "off",
    });
    await test.root.mutation(internal.tenants.addMember, {
      actor: SYSTEM,
      tenantId: off,
      userId,
      role: "member",
    });
    const appTenant = await test.root.mutation(internal.tenants.create, {
      actor: SYSTEM,
      slug: "fin",
      name: "Fin",
      mfaPolicy: "optional",
    });
    const clientDocId = await test.root.mutation(internal.clients.create, {
      actor: SYSTEM,
      tenantId: appTenant,
      name: "Financeiro",
      type: "public",
      redirectUris: ["https://fin.mmlo.app/callback"],
      postLogoutRedirectUris: [],
      signupMode: "invite",
    });
    await test.root.run((ctx) => ctx.db.patch("clients", clientDocId, { requireMfa: true }));
    const authRequestId = "req-fin";
    await test.root.run(async (ctx) => {
      const client = await ctx.db.get("clients", clientDocId);
      await ctx.db.insert("oidcAuthRequests", {
        requestId: authRequestId,
        tenantId: appTenant,
        tenantSlug: "fin",
        clientDocId,
        clientId: client!.clientId,
        redirectUri: "https://fin.mmlo.app/callback",
        scope: "openid",
        status: "pending",
        createdAt: Date.now(),
        expiresAt: Date.now() + 600_000,
      });
    });
    const session = await signIn(test.client, "eva@mmlo.app");
    await expect(session.as.action(api.mfa.startTotpEnrollment, {})).rejects.toMatchObject(
      code("MFA_DISABLED"),
    );
    const started = await session.as.action(api.mfa.startTotpEnrollment, { authRequestId });
    const confirmed = await session.as.action(api.mfa.confirmTotpEnrollment, {
      code: await currentCode(started.secret),
      authRequestId,
    });
    expect(confirmed.backupCodes).toHaveLength(10);
  });
});
