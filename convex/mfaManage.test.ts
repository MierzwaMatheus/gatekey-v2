import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import { createAuthTest } from "../tests/auth/setup";
import {
  currentCode,
  MFA_TEST_KEY,
  registerUser,
  signIn,
  type AuthTest,
} from "../tests/mfa/setup";

const T0 = Date.UTC(2027, 0, 1, 12, 0, 0);
const STEP = 30_000;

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

/** Cadastra o TOTP e devolve a sessão (verificada) usada no cadastro. */
async function enrolled(test: AuthTest, email: string) {
  const userId = await registerUser(test, email);
  const session = await signIn(test.client, email);
  const { secret } = await session.as.action(api.mfa.startTotpEnrollment, {});
  const { backupCodes } = await session.as.action(api.mfa.confirmTotpEnrollment, {
    code: await currentCode(secret),
  });
  vi.setSystemTime(T0 + STEP);
  return { userId, secret, backupCodes, ...session };
}

async function audit(test: AuthTest, action: string) {
  return await test.root.run(async (ctx) =>
    (await ctx.db.query("auditLog").collect()).filter((e) => e.action === action),
  );
}

describe("desativar o TOTP", () => {
  test("exige código válido; desativado, o login volta a não pedir MFA", async () => {
    const test = createAuthTest();
    const { userId, secret, as } = await enrolled(test, "ana@mmlo.app");

    await expect(
      as.action(api.mfa.disableTotp, { code: await currentCode(secret, 5) }),
    ).rejects.toMatchObject(code("MFA_INVALID_CODE"));
    expect(await as.query(api.mfa.status, {})).toMatchObject({ totpEnabled: true });

    await as.action(api.mfa.disableTotp, { code: await currentCode(secret) });
    expect(await as.query(api.mfa.status, {})).toMatchObject({
      totpEnabled: false,
      backupCodesRemaining: 0,
    });
    const rows = await test.root.run(async (ctx) => ({
      totp: await ctx.db.query("mfaTotp").collect(),
      codes: await ctx.db.query("mfaBackupCodes").collect(),
    }));
    expect(rows).toEqual({ totp: [], codes: [] });

    const disabled = await audit(test, "mfa.totp_disabled");
    expect(disabled).toHaveLength(1);
    expect(disabled[0]).toMatchObject({
      actor: { type: "user", userId },
      target: { type: "user", id: userId },
      details: { method: "totp" },
    });

    const next = await signIn(test.client, "ana@mmlo.app");
    expect(await next.as.query(api.auth.getCurrentSession)).toMatchObject({
      mfaStatus: "not_required",
    });
  });

  test("aceita backup code no lugar do TOTP", async () => {
    const test = createAuthTest();
    const { backupCodes, as } = await enrolled(test, "bia@mmlo.app");
    await as.action(api.mfa.disableTotp, { code: backupCodes[3]! });
    expect(await as.query(api.mfa.status, {})).toMatchObject({ totpEnabled: false });
    expect((await audit(test, "mfa.totp_disabled"))[0]).toMatchObject({
      details: { method: "backup_code" },
    });
  });

  test("com MFA obrigatório, desativar leva o próximo login a 'precisa cadastrar'", async () => {
    const test = createAuthTest();
    const { userId, secret, as } = await enrolled(test, "caio@mmlo.app");
    await test.root.mutation(internal.authSession.setUserMfaRequired, { userId, required: true });
    await as.action(api.mfa.disableTotp, { code: await currentCode(secret) });
    const next = await signIn(test.client, "caio@mmlo.app");
    expect(await next.as.query(api.auth.getCurrentSession)).toMatchObject({
      mfaStatus: "enroll_required",
    });
  });

  test("recusa em sessão ainda pendente e para quem não tem TOTP", async () => {
    const test = createAuthTest();
    const { secret } = await enrolled(test, "duda@mmlo.app");
    const pending = await signIn(test.client, "duda@mmlo.app");
    await expect(
      pending.as.action(api.mfa.disableTotp, { code: await currentCode(secret) }),
    ).rejects.toMatchObject(code("MFA_PENDING"));

    await registerUser(test, "eva@mmlo.app");
    const plain = await signIn(test.client, "eva@mmlo.app");
    await expect(plain.as.action(api.mfa.disableTotp, { code: "123456" })).rejects.toMatchObject(
      code("MFA_NOT_ENABLED"),
    );
  });
});

describe("regenerar backup codes", () => {
  test("gera 10 novos, invalida os antigos e registra no audit log", async () => {
    const test = createAuthTest();
    const { userId, backupCodes: old, as } = await enrolled(test, "fabio@mmlo.app");

    // Gasta um código antigo num login.
    const other = await signIn(test.client, "fabio@mmlo.app");
    await other.as.action(api.mfa.verifyChallenge, { code: old[0]! });
    expect(await as.query(api.mfa.status, {})).toMatchObject({ backupCodesRemaining: 9 });

    const { backupCodes } = await as.action(api.mfa.regenerateBackupCodes, {});
    expect(backupCodes).toHaveLength(10);
    expect(backupCodes.filter((c) => old.includes(c))).toEqual([]);
    expect(await as.query(api.mfa.status, {})).toMatchObject({ backupCodesRemaining: 10 });

    const regen = await audit(test, "mfa.backup_codes_regenerated");
    expect(regen).toHaveLength(1);
    expect(regen[0]).toMatchObject({ actor: { type: "user", userId }, details: { count: 10 } });

    const next = await signIn(test.client, "fabio@mmlo.app");
    await expect(
      next.as.action(api.mfa.verifyChallenge, { code: old[1]! }),
    ).rejects.toMatchObject(code("MFA_INVALID_CODE"));
    await next.as.action(api.mfa.verifyChallenge, { code: backupCodes[0]! });
  });

  test("recusa sem TOTP ativo e em sessão pendente", async () => {
    const test = createAuthTest();
    await registerUser(test, "gil@mmlo.app");
    const plain = await signIn(test.client, "gil@mmlo.app");
    await expect(plain.as.action(api.mfa.regenerateBackupCodes, {})).rejects.toMatchObject(
      code("MFA_NOT_ENABLED"),
    );

    await enrolled(test, "hugo@mmlo.app");
    const pending = await signIn(test.client, "hugo@mmlo.app");
    await expect(pending.as.action(api.mfa.regenerateBackupCodes, {})).rejects.toMatchObject(
      code("MFA_PENDING"),
    );
  });
});
