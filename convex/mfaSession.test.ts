import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { createAuthTest } from "../tests/auth/setup";
import { registerUser, signIn, SYSTEM, type AuthTest } from "../tests/mfa/setup";

const T0 = Date.UTC(2027, 0, 1, 12, 0, 0);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(T0);
});
afterEach(() => vi.useRealTimers());

async function tenant(test: AuthTest, slug: string, mfaPolicy: "off" | "optional" | "required") {
  return await test.root.mutation(internal.tenants.create, {
    actor: SYSTEM,
    slug,
    name: slug,
    mfaPolicy,
  });
}

async function member(test: AuthTest, tenantId: Id<"tenants">, userId: Id<"users">) {
  await test.root.mutation(internal.tenants.addMember, {
    actor: SYSTEM,
    tenantId,
    userId,
    role: "member",
  });
}

describe("estado de MFA da sessão no login por senha", () => {
  test("sem tenant e sem TOTP: não pede MFA", async () => {
    const test = createAuthTest();
    await registerUser(test, "ana@mmlo.app");
    const { as } = await signIn(test.client, "ana@mmlo.app");
    expect(await as.query(api.auth.getCurrentSession)).toMatchObject({
      mfaStatus: "not_required",
      mfaPending: false,
    });
    expect(await as.query(api.auth.isFullyAuthenticated)).toBe(true);
  });

  test("tenant obrigatório e sem TOTP: sessão fica em 'precisa cadastrar MFA'", async () => {
    const test = createAuthTest();
    const userId = await registerUser(test, "bia@mmlo.app");
    await member(test, await tenant(test, "acme", "required"), userId);
    const { as } = await signIn(test.client, "bia@mmlo.app");
    expect(await as.query(api.auth.getCurrentSession)).toMatchObject({
      mfaStatus: "enroll_required",
      mfaPending: true,
    });
    expect(await as.query(api.auth.isFullyAuthenticated)).toBe(false);
  });

  test("vale a mais restrita entre os tenants, inclusive o tenant de um grant", async () => {
    const test = createAuthTest();
    const userId = await registerUser(test, "caio@mmlo.app");
    await member(test, await tenant(test, "livre", "off"), userId);
    const strict = await tenant(test, "estrito", "required");
    const clientId = await test.root.mutation(internal.clients.create, {
      actor: SYSTEM,
      tenantId: strict,
      name: "App",
      type: "public",
      redirectUris: ["https://app.example.com/cb"],
    });
    await test.root.run(async (ctx) => {
      await ctx.db.insert("grants", {
        tenantId: strict,
        clientId,
        userId,
        profile: "admin",
        scopes: [],
        modifiers: [],
        dimensions: [],
      });
    });
    const { as } = await signIn(test.client, "caio@mmlo.app");
    expect(await as.query(api.auth.getCurrentSession)).toMatchObject({
      mfaStatus: "enroll_required",
    });
  });

  test("tenant desligado não pede MFA", async () => {
    const test = createAuthTest();
    const userId = await registerUser(test, "duda@mmlo.app");
    await member(test, await tenant(test, "livre", "off"), userId);
    const { as } = await signIn(test.client, "duda@mmlo.app");
    expect(await as.query(api.auth.getCurrentSession)).toMatchObject({
      mfaStatus: "not_required",
    });
  });

  async function insertTotp(test: AuthTest, userId: Id<"users">, status: "pending" | "active") {
    await test.root.run(async (ctx) => {
      await ctx.db.insert("mfaTotp", {
        userId,
        status,
        secret: { iv: "iv", ciphertext: "ct" },
        createdAt: T0,
        failedAttempts: 0,
        ...(status === "pending" ? { expiresAt: T0 + 600_000 } : { activatedAt: T0 }),
      });
    });
  }

  test("tenant desligado com TOTP confirmado: o código é pedido mesmo assim", async () => {
    const test = createAuthTest();
    const userId = await registerUser(test, "eva@mmlo.app");
    await member(test, await tenant(test, "livre", "off"), userId);
    await insertTotp(test, userId, "active");
    const { as } = await signIn(test.client, "eva@mmlo.app");
    expect(await as.query(api.auth.getCurrentSession)).toMatchObject({
      mfaStatus: "pending",
      mfaPending: true,
    });
  });

  test("tenant opcional com TOTP confirmado: pede o código", async () => {
    const test = createAuthTest();
    const userId = await registerUser(test, "fabi@mmlo.app");
    await member(test, await tenant(test, "opc", "optional"), userId);
    await insertTotp(test, userId, "active");
    const { as } = await signIn(test.client, "fabi@mmlo.app");
    expect(await as.query(api.auth.getCurrentSession)).toMatchObject({ mfaStatus: "pending" });
  });

  test("TOTP só iniciado (não confirmado) não conta, nem com tenant desligado", async () => {
    const test = createAuthTest();
    const userId = await registerUser(test, "gil@mmlo.app");
    await member(test, await tenant(test, "livre", "off"), userId);
    await insertTotp(test, userId, "pending");
    const { as } = await signIn(test.client, "gil@mmlo.app");
    expect(await as.query(api.auth.getCurrentSession)).toMatchObject({
      mfaStatus: "not_required",
      mfaPending: false,
    });
  });

  test("super admin é sempre obrigatório, mesmo em tenant desligado", async () => {
    const test = createAuthTest();
    const userId = await registerUser(test, "root@mmlo.app");
    await member(test, await tenant(test, "livre", "off"), userId);
    await test.root.mutation(internal.tenants.addSuperAdmin, { actor: SYSTEM, userId });
    const { as } = await signIn(test.client, "root@mmlo.app");
    expect(await as.query(api.auth.getCurrentSession)).toMatchObject({
      mfaStatus: "enroll_required",
      mfaPending: true,
    });
  });
});
