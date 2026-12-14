import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { createAuthTest, extractEmailCode, sentEmails, sessionIdentity } from "../tests/auth/setup";
import {
  MFA_LOCK_BASE_MS,
  MFA_LOCK_MAX_MS,
  MFA_MAX_FAILURES_PER_SESSION,
  MFA_MAX_FAILURES_BEFORE_LOCK,
} from "./lib/mfaLockout";
import {
  currentCode,
  MFA_TEST_KEY,
  PASSWORD,
  registerUser,
  signIn,
  SYSTEM,
  type AuthTest,
} from "../tests/mfa/setup";

const T0 = Date.UTC(2027, 0, 1, 12, 0, 0);
const STEP = 30_000;
const HOUR = 3_600_000;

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

async function enrolled(test: AuthTest, email: string) {
  const userId = await registerUser(test, email);
  const { as } = await signIn(test.client, email);
  const { secret } = await as.action(api.mfa.startTotpEnrollment, {});
  await as.action(api.mfa.confirmTotpEnrollment, { code: await currentCode(secret) });
  vi.setSystemTime(Date.now() + STEP);
  return { userId, secret };
}

async function audit(test: AuthTest, action: string) {
  return await test.root.run(async (ctx) =>
    (await ctx.db.query("auditLog").collect()).filter((e) => e.action === action),
  );
}

/** Erra o código `n` vezes, cada sessão no máximo 4 vezes (abaixo do corte por sessão). */
async function failTimes(test: AuthTest, email: string, secret: string, n: number) {
  const wrong = await currentCode(secret, 5);
  let left = n;
  while (left > 0) {
    const { as } = await signIn(test.client, email);
    const batch = Math.min(left, MFA_MAX_FAILURES_PER_SESSION - 1);
    for (let i = 0; i < batch; i++) {
      await as.action(api.mfa.verifyChallenge, { code: wrong }).catch((e: unknown) => e);
    }
    left -= batch;
  }
}

/** Passa a janela do rate limit por usuário, para isolar o bloqueio de MFA. */
function skipRateWindow() {
  vi.setSystemTime(Date.now() + 15 * 60_000 + 1);
}

describe("constantes do bloqueio", () => {
  test("5 erros por sessão, 10 seguidos para bloquear, 1 h dobrando até 24 h", () => {
    expect(MFA_MAX_FAILURES_PER_SESSION).toBe(5);
    expect(MFA_MAX_FAILURES_BEFORE_LOCK).toBe(10);
    expect(MFA_LOCK_BASE_MS).toBe(HOUR);
    expect(MFA_LOCK_MAX_MS).toBe(24 * HOUR);
  });
});

describe("corte por sessão", () => {
  test("no 5º erro a sessão pendente cai e é preciso digitar a senha de novo", async () => {
    const test = createAuthTest();
    const { secret } = await enrolled(test, "ana@mmlo.app");
    const { as } = await signIn(test.client, "ana@mmlo.app");
    const wrong = await currentCode(secret, 5);
    for (let i = 0; i < 4; i++) {
      await expect(as.action(api.mfa.verifyChallenge, { code: wrong })).rejects.toMatchObject(
        code("MFA_INVALID_CODE"),
      );
    }
    await expect(as.action(api.mfa.verifyChallenge, { code: wrong })).rejects.toMatchObject(
      code("MFA_SESSION_ENDED"),
    );
    expect(await as.query(api.auth.getCurrentSession)).toBeNull();

    // Uma sessão nova (senha de novo) aceita o código certo.
    const again = await signIn(test.client, "ana@mmlo.app");
    await again.as.action(api.mfa.verifyChallenge, { code: await currentCode(secret) });
    expect(await again.as.query(api.auth.isFullyAuthenticated)).toBe(true);
  });
});

describe("bloqueio da conta", () => {
  test("10 erros seguidos em sessões diferentes bloqueiam por 1 h, mesmo com o código certo", async () => {
    const test = createAuthTest();
    const { userId, secret } = await enrolled(test, "bia@mmlo.app");
    await failTimes(test, "bia@mmlo.app", secret, 9);
    const { as } = await signIn(test.client, "bia@mmlo.app");
    const locked = await as
      .action(api.mfa.verifyChallenge, { code: await currentCode(secret, 5) })
      .then(
        () => null,
        (e: { data: { code: string; lockedUntil: number } }) => e.data,
      );
    expect(locked).toMatchObject({ code: "MFA_LOCKED" });
    const lockedAt = Date.now();
    expect(locked!.lockedUntil - lockedAt).toBeCloseTo(HOUR, -2);

    skipRateWindow();
    const s = await signIn(test.client, "bia@mmlo.app");
    await expect(
      s.as.action(api.mfa.verifyChallenge, { code: await currentCode(secret) }),
    ).rejects.toMatchObject(code("MFA_LOCKED"));
    expect(await s.as.query(api.mfa.status, {})).toMatchObject({
      lockedUntil: locked!.lockedUntil,
    });

    const events = await audit(test, "mfa.locked");
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      target: { type: "user", id: userId },
      details: { lockedUntil: locked!.lockedUntil, lockouts: 1 },
    });

    vi.setSystemTime(locked!.lockedUntil + 1);
    await s.as.action(api.mfa.verifyChallenge, { code: await currentCode(secret) });
    expect(await s.as.query(api.auth.isFullyAuthenticated)).toBe(true);
  });

  test("quando o 10º erro é também o 5º da sessão, bloqueia sem derrubar a sessão", async () => {
    const test = createAuthTest();
    const { secret } = await enrolled(test, "iris@mmlo.app");
    const wrong = await currentCode(secret, 5);
    const first = await signIn(test.client, "iris@mmlo.app");
    for (let i = 0; i < 5; i++) {
      await first.as.action(api.mfa.verifyChallenge, { code: wrong }).catch((e: unknown) => e);
    }
    const second = await signIn(test.client, "iris@mmlo.app");
    for (let i = 0; i < 4; i++) {
      await second.as.action(api.mfa.verifyChallenge, { code: wrong }).catch((e: unknown) => e);
    }
    await expect(second.as.action(api.mfa.verifyChallenge, { code: wrong })).rejects.toMatchObject(
      code("MFA_LOCKED"),
    );
    // A tela continua na sessão para mostrar até quando está bloqueado.
    expect(await second.as.query(api.auth.getCurrentSession)).not.toBeNull();
  });

  test("tentativa durante o bloqueio não conta como erro", async () => {
    const test = createAuthTest();
    const { secret } = await enrolled(test, "caio@mmlo.app");
    await failTimes(test, "caio@mmlo.app", secret, 10);
    const lockedAt = Date.now();
    await failTimes(test, "caio@mmlo.app", secret, 3);
    vi.setSystemTime(lockedAt + HOUR + 1);
    // Depois do bloqueio, 9 erros ainda não bloqueiam de novo.
    await failTimes(test, "caio@mmlo.app", secret, 9);
    skipRateWindow();
    const { as } = await signIn(test.client, "caio@mmlo.app");
    await as.action(api.mfa.verifyChallenge, { code: await currentCode(secret) });
  });

  test("bloqueios seguidos dobram o prazo até o máximo de 24 h; o acerto zera a escada", async () => {
    const test = createAuthTest();
    const { secret } = await enrolled(test, "duda@mmlo.app");
    const expected = [1, 2, 4, 8, 16, 24, 24];
    for (const hours of expected) {
      await failTimes(test, "duda@mmlo.app", secret, 10);
      const status = await test.root.run(async (ctx) =>
        (await ctx.db.query("mfaTotp").collect()).find((r) => r.status === "active"),
      );
      expect(status!.lockedUntil! - Date.now()).toBeCloseTo(hours * HOUR, -2);
      vi.setSystemTime(status!.lockedUntil! + 1);
      skipRateWindow();
    }
    const { as } = await signIn(test.client, "duda@mmlo.app");
    await as.action(api.mfa.verifyChallenge, { code: await currentCode(secret) });
    vi.setSystemTime(Date.now() + STEP);
    skipRateWindow();
    await failTimes(test, "duda@mmlo.app", secret, 10);
    const row = await test.root.run(async (ctx) =>
      (await ctx.db.query("mfaTotp").collect()).find((r) => r.status === "active"),
    );
    expect(row!.lockedUntil! - Date.now()).toBeCloseTo(HOUR, -2);
  });

  test("o bloqueio manda e-mail ao dono com o prazo e o caminho para trocar a senha", async () => {
    const test = createAuthTest();
    const { secret } = await enrolled(test, "eva@mmlo.app");
    const before = (await sentEmails(test.root)).length;
    await failTimes(test, "eva@mmlo.app", secret, 10);
    const mails = (await sentEmails(test.root)).slice(before);
    expect(mails).toHaveLength(1);
    expect(mails[0]!.to).toEqual(["eva@mmlo.app"]);
    expect(mails[0]!.subject).toMatch(/verificação em duas etapas bloqueada/i);
    expect(mails[0]!.text).toContain("/reset-password");
    expect(mails[0]!.text).not.toContain(await currentCode(secret, 5));
  });
});

describe("desbloqueio", () => {
  test("recuperar a senha desbloqueia o MFA e zera a escada", async () => {
    const test = createAuthTest();
    const { secret } = await enrolled(test, "fabio@mmlo.app");
    await failTimes(test, "fabio@mmlo.app", secret, 10);

    const recovery = await test.client.mutation(api.auth.startPasswordRecovery, {
      email: "fabio@mmlo.app",
    });
    if (!recovery.success) throw new Error("recovery start failed");
    const mails = await sentEmails(test.root);
    const reset = await test.client.mutation(api.auth.completePasswordRecovery, {
      emailCode: extractEmailCode(mails[mails.length - 1]!),
      browserSecret: recovery.browserSecret,
      newPassword: `${PASSWORD}-novo`,
    });
    expect(reset.status).toBe("complete");

    const row = await test.root.run(async (ctx) =>
      (await ctx.db.query("mfaTotp").collect()).find((r) => r.status === "active"),
    );
    expect(row).toMatchObject({ failedAttempts: 0, lockouts: 0 });
    expect(row!.lockedUntil).toBeUndefined();
    expect(await audit(test, "mfa.unlocked")).toHaveLength(1);

    // Desbloqueado, entra na hora: o limite de tentativas por usuário também zera.
    const login = await test.client.mutation(api.auth.signInWithEmailPassword, {
      email: "fabio@mmlo.app",
      password: `${PASSWORD}-novo`,
    });
    if (login.status !== "complete") throw new Error("signIn failed");
    const as = test.client.withIdentity(sessionIdentity(login.tokens));
    await as.action(api.mfa.verifyChallenge, { code: await currentCode(secret) });
    expect(await as.query(api.auth.isFullyAuthenticated)).toBe(true);
  });

  test("admin do tenant desbloqueia pelo painel, com registro na auditoria", async () => {
    const test = createAuthTest();
    const { userId, secret } = await enrolled(test, "gil@mmlo.app");
    const { adminAs, tenantId } = await tenantAdminWithMember(test, userId);
    await failTimes(test, "gil@mmlo.app", secret, 10);

    await adminAs.mutation(api.admin.users.unlockMfa, { tenantId, userId });
    skipRateWindow();
    const { as } = await signIn(test.client, "gil@mmlo.app");
    await as.action(api.mfa.verifyChallenge, { code: await currentCode(secret) });

    const events = await audit(test, "mfa.unlocked");
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      actor: { type: "user" },
      target: { type: "user", id: userId },
      details: { by: "admin" },
    });
  });

  test("quem não é admin do tenant não desbloqueia", async () => {
    const test = createAuthTest();
    const { userId } = await enrolled(test, "hugo@mmlo.app");
    const { tenantId } = await tenantAdminWithMember(test, userId);
    const { as } = await signIn(test.client, "hugo@mmlo.app");
    await expect(as.mutation(api.admin.users.unlockMfa, { tenantId, userId })).rejects.toThrow();
  });
});

/** Cria um tenant com um admin e põe `memberId` como membro comum. */
async function tenantAdminWithMember(test: AuthTest, memberId: Id<"users">) {
  const email = `admin-${memberId}@mmlo.app`;
  const adminId = await registerUser(test, email);
  const tenantId = await test.root.mutation(internal.tenants.create, {
    actor: SYSTEM,
    slug: "acme",
    name: "Acme",
  });
  await test.root.mutation(internal.tenants.addMember, {
    actor: SYSTEM,
    tenantId,
    userId: adminId,
    role: "admin",
  });
  await test.root.mutation(internal.tenants.addMember, {
    actor: SYSTEM,
    tenantId,
    userId: memberId,
    role: "member",
  });
  const { as: adminAs } = await signIn(test.client, email);
  return { adminAs, tenantId };
}
