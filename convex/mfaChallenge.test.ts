import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "./_generated/api";
import { createAuthTest } from "../tests/auth/setup";
import { RATE_LIMITS } from "./lib/rateLimitConfig";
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

/** Cadastra o TOTP numa sessão própria e devolve o segredo e os backup codes. */
async function enrolled(test: AuthTest, email: string) {
  const userId = await registerUser(test, email);
  const { as } = await signIn(test.client, email);
  const { secret } = await as.action(api.mfa.startTotpEnrollment, {});
  const { backupCodes } = await as.action(api.mfa.confirmTotpEnrollment, {
    code: await currentCode(secret),
  });
  return { userId, secret, backupCodes };
}

async function audit(test: AuthTest, action: string) {
  return await test.root.run(async (ctx) =>
    (await ctx.db.query("auditLog").collect()).filter((e) => e.action === action),
  );
}

describe("desafio de MFA no login", () => {
  test("código errado mantém pendente; código certo verifica a sessão", async () => {
    const test = createAuthTest();
    const { secret } = await enrolled(test, "ana@mmlo.app");
    vi.setSystemTime(T0 + STEP);
    const { as } = await signIn(test.client, "ana@mmlo.app");
    expect(await as.query(api.auth.isFullyAuthenticated)).toBe(false);

    await expect(
      as.action(api.mfa.verifyChallenge, { code: await currentCode(secret, 5) }),
    ).rejects.toMatchObject(code("MFA_INVALID_CODE"));
    expect(await as.query(api.auth.getCurrentSession)).toMatchObject({ mfaStatus: "pending" });

    const result = await as.action(api.mfa.verifyChallenge, { code: await currentCode(secret) });
    expect(result).toEqual({ method: "totp", backupCodesRemaining: 10 });
    expect(await as.query(api.auth.getCurrentSession)).toMatchObject({ mfaStatus: "verified" });
    expect(await as.query(api.auth.isFullyAuthenticated)).toBe(true);
  });

  test("replay: o mesmo código (ou um de passo já usado) não vale de novo", async () => {
    const test = createAuthTest();
    const { secret } = await enrolled(test, "bia@mmlo.app");

    // O código usado na confirmação do cadastro já foi gasto.
    const a = await signIn(test.client, "bia@mmlo.app");
    await expect(
      a.as.action(api.mfa.verifyChallenge, { code: await currentCode(secret) }),
    ).rejects.toMatchObject(code("MFA_INVALID_CODE"));

    // Código do passo seguinte (janela +1) vale uma vez.
    const next = await currentCode(secret, 1);
    await a.as.action(api.mfa.verifyChallenge, { code: next });

    const b = await signIn(test.client, "bia@mmlo.app");
    await expect(b.as.action(api.mfa.verifyChallenge, { code: next })).rejects.toMatchObject(
      code("MFA_INVALID_CODE"),
    );
    // Passo anterior ao último usado também é recusado, mesmo dentro da janela.
    vi.setSystemTime(T0 + STEP);
    await expect(
      b.as.action(api.mfa.verifyChallenge, { code: await currentCode(secret, -1) }),
    ).rejects.toMatchObject(code("MFA_INVALID_CODE"));
    vi.setSystemTime(T0 + 2 * STEP);
    await b.as.action(api.mfa.verifyChallenge, { code: await currentCode(secret) });
    expect(await b.as.query(api.auth.isFullyAuthenticated)).toBe(true);
  });

  test("backup code vale uma vez, desconta do contador e vai para o audit log", async () => {
    const test = createAuthTest();
    const { userId, backupCodes } = await enrolled(test, "caio@mmlo.app");
    const [first] = backupCodes;

    const a = await signIn(test.client, "caio@mmlo.app");
    const result = await a.as.action(api.mfa.verifyChallenge, { code: first!.toUpperCase() });
    expect(result).toEqual({ method: "backup_code", backupCodesRemaining: 9 });
    expect(await a.as.query(api.mfa.status, {})).toMatchObject({ backupCodesRemaining: 9 });

    const used = await audit(test, "mfa.backup_code_used");
    expect(used).toHaveLength(1);
    expect(used[0]).toMatchObject({
      actor: { type: "user", userId },
      target: { type: "user", id: userId },
      details: { remaining: 9 },
    });
    expect(JSON.stringify(used)).not.toContain(first!);

    const b = await signIn(test.client, "caio@mmlo.app");
    await expect(b.as.action(api.mfa.verifyChallenge, { code: first! })).rejects.toMatchObject(
      code("MFA_INVALID_CODE"),
    );
    await b.as.action(api.mfa.verifyChallenge, { code: backupCodes[1]! });
  });

  test("só vale em sessão pendente de desafio", async () => {
    const test = createAuthTest();
    await registerUser(test, "duda@mmlo.app");
    const { as } = await signIn(test.client, "duda@mmlo.app");
    await expect(as.action(api.mfa.verifyChallenge, { code: "123456" })).rejects.toMatchObject(
      code("MFA_NOT_PENDING"),
    );
    await expect(
      test.client.action(api.mfa.verifyChallenge, { code: "123456" }),
    ).rejects.toMatchObject(code("NOT_LOGGED_IN"));
  });

  test("falhas repetidas vão para o audit log uma vez por sequência, sem o código", async () => {
    const test = createAuthTest();
    const { userId, secret } = await enrolled(test, "eva@mmlo.app");
    vi.setSystemTime(T0 + STEP);
    const { as } = await signIn(test.client, "eva@mmlo.app");
    const wrong = await currentCode(secret, 5);
    for (let i = 0; i < 5; i++) {
      await expect(as.action(api.mfa.verifyChallenge, { code: wrong })).rejects.toMatchObject(
        code("MFA_INVALID_CODE"),
      );
    }
    let failed = await audit(test, "mfa.challenge_failed_repeatedly");
    expect(failed).toHaveLength(1);
    expect(failed[0]).toMatchObject({
      actor: { type: "user", userId },
      target: { type: "user", id: userId },
      details: { failedAttempts: 5, ip: "203.0.113.7" },
    });
    expect(JSON.stringify(failed)).not.toContain(wrong);

    // O acerto zera a sequência.
    await as.action(api.mfa.verifyChallenge, { code: await currentCode(secret) });
    const again = await signIn(test.client, "eva@mmlo.app");
    for (let i = 0; i < 4; i++) {
      await expect(
        again.as.action(api.mfa.verifyChallenge, { code: wrong }),
      ).rejects.toMatchObject(code("MFA_INVALID_CODE"));
    }
    failed = await audit(test, "mfa.challenge_failed_repeatedly");
    expect(failed).toHaveLength(1);
  });
});

describe("rate limit do desafio (mfa_challenge)", () => {
  test("limites nomeados por usuário e por IP", () => {
    expect(RATE_LIMITS["mfa_challenge.user"]).toEqual({ limit: 10, windowMs: 15 * 60_000 });
    expect(RATE_LIMITS["mfa_challenge.ip"]).toEqual({ limit: 30, windowMs: 15 * 60_000 });
  });

  test("bloqueia o usuário depois do limite, com retryAfter, e libera na janela seguinte", async () => {
    const test = createAuthTest();
    const { secret } = await enrolled(test, "fabio@mmlo.app");
    vi.setSystemTime(T0 + STEP);
    const { as } = await signIn(test.client, "fabio@mmlo.app");
    const wrong = await currentCode(secret, 5);
    for (let i = 0; i < 10; i++) {
      await expect(as.action(api.mfa.verifyChallenge, { code: wrong })).rejects.toMatchObject(
        code("MFA_INVALID_CODE"),
      );
    }
    // Nem o código certo passa enquanto bloqueado.
    const blocked = (await as
      .action(api.mfa.verifyChallenge, { code: await currentCode(secret) })
      .then(
        () => null,
        (e: { data: { code: string; name: string; retryAfter: number } }) => e.data,
      ))!;
    expect(blocked).toMatchObject({ code: "RATE_LIMITED", name: "mfa_challenge.user" });
    expect(blocked.retryAfter).toBeGreaterThan(0);

    vi.setSystemTime(T0 + STEP + 15 * 60_000 + 1);
    await as.action(api.mfa.verifyChallenge, { code: await currentCode(secret) });
    expect(await as.query(api.auth.isFullyAuthenticated)).toBe(true);
  });

  test("bloqueia o IP somando tentativas de usuários diferentes", async () => {
    const test = createAuthTest();
    const sessions = [];
    for (const name of ["g1", "g2", "g3", "g4"]) {
      const { secret } = await enrolled(test, `${name}@mmlo.app`);
      sessions.push({ secret, ...(await signIn(test.client, `${name}@mmlo.app`)) });
    }
    vi.setSystemTime(T0 + STEP);
    for (const s of sessions.slice(0, 3)) {
      const wrong = await currentCode(s.secret, 5);
      for (let i = 0; i < 10; i++) {
        await expect(s.as.action(api.mfa.verifyChallenge, { code: wrong })).rejects.toMatchObject(
          code("MFA_INVALID_CODE"),
        );
      }
    }
    const last = sessions[3]!;
    await expect(
      last.as.action(api.mfa.verifyChallenge, { code: await currentCode(last.secret) }),
    ).rejects.toMatchObject({ data: expect.objectContaining({ name: "mfa_challenge.ip" }) });
  });
});
