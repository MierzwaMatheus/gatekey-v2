import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { internal } from "./_generated/api";
import { RATE_LIMITS } from "./lib/rateLimitConfig";
import { enforceRateLimit, RateLimitError } from "./rateLimit";
import schema from "./schema";
import { modules } from "./test.setup";

const T0 = Date.UTC(2027, 0, 1, 12, 0, 0);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(T0);
});
afterEach(() => vi.useRealTimers());

// Mesma forma do ctx de uma action: só `runMutation` importa para o helper.
function actionCtx(t: ReturnType<typeof convexTest>) {
  const mutate = t.mutation as (ref: unknown, args: unknown) => Promise<unknown>;
  return { runMutation: (ref: unknown, args: unknown) => mutate(ref, args) } as never;
}

describe("configuração", () => {
  test("define os limites nomeados do escopo (#19)", () => {
    expect(Object.keys(RATE_LIMITS).sort()).toEqual([
      "invite.accept.ip",
      "login.email",
      "login.ip",
      "management_api.client",
      "mfa_challenge.ip",
      "mfa_challenge.user",
      "phone_login.ip",
      "reset.email",
      "reset.ip",
      "token.client",
      "token.ip",
    ]);
    for (const cfg of Object.values(RATE_LIMITS)) {
      expect(cfg.limit).toBeGreaterThan(0);
      expect(cfg.windowMs).toBeGreaterThan(0);
    }
  });
});

describe("enforceRateLimit", () => {
  test("deixa passar até o limite e bloqueia a tentativa seguinte com retryAfter", async () => {
    const t = convexTest(schema, modules);
    const ctx = actionCtx(t);
    const { limit, windowMs } = RATE_LIMITS["login.email"];
    for (let i = 0; i < limit; i++) await enforceRateLimit(ctx, "login.email", "a@b.c");
    vi.setSystemTime(T0 + 10_000);
    const err = await enforceRateLimit(ctx, "login.email", "a@b.c").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RateLimitError);
    const e = err as RateLimitError;
    expect(e.data.code).toBe("RATE_LIMITED");
    expect(e.data.name).toBe("login.email");
    expect(e.data.retryAfter).toBe(Math.ceil((windowMs - 10_000) / 1000));
  });

  test("chaves diferentes e limites diferentes não se misturam", async () => {
    const t = convexTest(schema, modules);
    const ctx = actionCtx(t);
    const { limit } = RATE_LIMITS["login.email"];
    for (let i = 0; i < limit; i++) await enforceRateLimit(ctx, "login.email", "a@b.c");
    await expect(enforceRateLimit(ctx, "login.email", "outro@b.c")).resolves.toBeUndefined();
    await expect(enforceRateLimit(ctx, "login.ip", "a@b.c")).resolves.toBeUndefined();
  });

  test("a janela expira e libera de novo", async () => {
    const t = convexTest(schema, modules);
    const ctx = actionCtx(t);
    const { limit, windowMs } = RATE_LIMITS["reset.ip"];
    for (let i = 0; i < limit; i++) await enforceRateLimit(ctx, "reset.ip", "1.2.3.4");
    await expect(enforceRateLimit(ctx, "reset.ip", "1.2.3.4")).rejects.toBeInstanceOf(
      RateLimitError,
    );
    vi.setSystemTime(T0 + windowMs + 1);
    await expect(enforceRateLimit(ctx, "reset.ip", "1.2.3.4")).resolves.toBeUndefined();
  });

  test("tentativa bloqueada não estende a janela", async () => {
    const t = convexTest(schema, modules);
    const ctx = actionCtx(t);
    const { limit, windowMs } = RATE_LIMITS["token.ip"];
    for (let i = 0; i < limit; i++) await enforceRateLimit(ctx, "token.ip", "9.9.9.9");
    for (let i = 0; i < 5; i++)
      await enforceRateLimit(ctx, "token.ip", "9.9.9.9").catch(() => undefined);
    vi.setSystemTime(T0 + windowMs + 1);
    await expect(enforceRateLimit(ctx, "token.ip", "9.9.9.9")).resolves.toBeUndefined();
  });
});

describe("limpeza", () => {
  test("purgeExpired apaga contadores de janelas já vencidas", async () => {
    const t = convexTest(schema, modules);
    const ctx = actionCtx(t);
    await enforceRateLimit(ctx, "invite.accept.ip", "1.1.1.1");
    vi.setSystemTime(T0 + 48 * 3_600_000);
    await enforceRateLimit(ctx, "invite.accept.ip", "2.2.2.2");
    await t.mutation(internal.rateLimit.purgeExpired, {});
    const rows = await t.run(async (c) => await c.db.query("rateLimits").collect());
    expect(rows.map((r) => r.key)).toEqual(["2.2.2.2"]);
  });
});

describe("audit log dos bloqueios", () => {
  test("grava rate_limit.blocked uma vez por janela, sem dado sensível, e sobrevive ao erro", async () => {
    const t = convexTest(schema, modules);
    const ctx = actionCtx(t);
    const tenantId = await t.mutation(internal.tenants.create, {
      actor: { type: "system" },
      slug: "mmlo",
      name: "mmlo",
    });
    const { limit, windowMs } = RATE_LIMITS["login.email"];
    const scope = { tenantId };
    for (let i = 0; i < limit; i++) await enforceRateLimit(ctx, "login.email", "a@b.c", scope);
    for (let i = 0; i < 3; i++)
      await enforceRateLimit(ctx, "login.email", "a@b.c", scope).catch(() => undefined);

    const blocked = (await t.query(internal.audit.listByTenant, { tenantId })).filter(
      (e) => e.action === "rate_limit.blocked",
    );
    expect(blocked).toHaveLength(1);
    expect(blocked[0]?.actor).toEqual({ type: "system" });
    expect(blocked[0]?.target).toEqual({ type: "rateLimit", id: "login.email:a@b.c" });
    expect(blocked[0]?.details).toEqual({
      name: "login.email",
      key: "a@b.c",
      limit,
      windowMs,
      retryAfter: Math.ceil(windowMs / 1000),
    });

    // Nova janela, novo bloqueio, novo registro.
    vi.setSystemTime(T0 + windowMs + 1);
    for (let i = 0; i < limit; i++) await enforceRateLimit(ctx, "login.email", "a@b.c", scope);
    await enforceRateLimit(ctx, "login.email", "a@b.c", scope).catch(() => undefined);
    const again = (await t.query(internal.audit.listByTenant, { tenantId })).filter(
      (e) => e.action === "rate_limit.blocked",
    );
    expect(again).toHaveLength(2);
  });
});
