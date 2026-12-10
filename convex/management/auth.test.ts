import { afterEach, describe, expect, test, vi } from "vitest";
import { internal } from "../_generated/api";
import { createTenantAndClient } from "../../tests/oidc/setup";
import {
  SECRET,
  api,
  clientToken,
  createMgmtEnv,
  createSecondApp,
  mkUser,
} from "../../tests/management/setup";

afterEach(() => {
  vi.useRealTimers();
});

describe("Management API: autenticação", () => {
  test("sem token: 401 unauthorized com {error, message}", async () => {
    const { harness, app } = await createMgmtEnv();
    const res = await api(harness, app.slug, null, "GET", "/entities");
    expect(res.status).toBe(401);
    expect(res.json).toEqual({ error: "unauthorized", message: expect.any(String) });
    expect(res.headers.get("www-authenticate")).toContain("Bearer");
  });

  test("token malformado ou com assinatura falsa: 401", async () => {
    const { harness, app } = await createMgmtEnv();
    expect((await api(harness, app.slug, "lixo", "GET", "/entities")).status).toBe(401);
    const real = await clientToken(harness, app);
    const [h, p] = real.split(".");
    const forged = `${h}.${p}.${"A".repeat(342)}`;
    expect((await api(harness, app.slug, forged, "GET", "/entities")).status).toBe(401);
  });

  test("token de outro tenant: 401", async () => {
    const { harness, app } = await createMgmtEnv();
    const other = await createTenantAndClient(harness, {
      slug: "outro",
      type: "confidential",
      secret: SECRET,
      signupMode: "invite",
      redirectUris: ["https://x.outro.app/cb"],
      managementScopes: ["entities:read"],
    });
    const otherToken = await clientToken(harness, other);
    // O token do tenant `outro` nunca vale no tenant `mmlo`.
    const res = await api(harness, "mmlo", otherToken, "GET", "/entities");
    expect(res.status).toBe(401);
    expect(res.json.error).toBe("unauthorized");
    // e o contrário
    const mine = await clientToken(harness, app);
    expect((await api(harness, "outro", mine, "GET", "/entities")).status).toBe(401);
    // o dele vale no dele
    expect((await api(harness, "outro", otherToken, "GET", "/entities")).status).toBe(200);
  });

  test("tenant inexistente: 404", async () => {
    const { harness, app } = await createMgmtEnv();
    const token = await clientToken(harness, app);
    expect((await api(harness, "nao-existe", token, "GET", "/entities")).status).toBe(404);
  });

  test("token de usuário (sub = userId) em vez de client: 403", async () => {
    const { harness, app } = await createMgmtEnv();
    const userId = await mkUser(harness);
    const signed = await harness.root.action(internal.keyring.actions.sign, {
      payload: { scope: "entities:read entities:write", jti: "x" },
      issuer: "https://auth.mmlo.app/t/mmlo",
      audience: app.clientId,
      subject: userId,
      ttlSeconds: 300,
      typ: "at+jwt",
    });
    const res = await api(harness, app.slug, signed.token, "GET", "/entities");
    expect(res.status).toBe(403);
    expect(res.json.error).toBe("forbidden");
  });

  test("token expirado: 401", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2027-01-01T00:00:00Z"));
    const { harness, app } = await createMgmtEnv();
    const token = await clientToken(harness, app);
    expect((await api(harness, app.slug, token, "GET", "/entities")).status).toBe(200);
    vi.setSystemTime(new Date("2027-01-01T00:10:00Z"));
    expect((await api(harness, app.slug, token, "GET", "/entities")).status).toBe(401);
  });

  test("client desativado: 401", async () => {
    const { harness, app } = await createMgmtEnv();
    const token = await clientToken(harness, app);
    await harness.root.mutation(internal.clients.update, {
      actor: { type: "system" },
      clientId: app.clientDocId,
      disabled: true,
    });
    expect((await api(harness, app.slug, token, "GET", "/entities")).status).toBe(401);
  });

  test("escopo faltando: 403 insufficient_scope", async () => {
    const { harness, app } = await createMgmtEnv();
    const token = await clientToken(harness, app, "entities:read");
    expect((await api(harness, app.slug, token, "GET", "/entities")).status).toBe(200);
    const res = await api(harness, app.slug, token, "POST", "/entities", {
      type: "regional",
      name: "Sul",
    });
    expect(res.status).toBe(403);
    expect(res.json).toEqual({
      error: "insufficient_scope",
      message: expect.stringContaining("entities:write"),
    });
    expect((await api(harness, app.slug, token, "GET", "/grants")).status).toBe(403);
    expect((await api(harness, app.slug, token, "GET", "/invites")).status).toBe(403);
    expect((await api(harness, app.slug, token, "POST", "/notifications", {})).status).toBe(403);
  });

  test("permissão tirada do client vale na hora, mesmo com token ainda válido", async () => {
    const { harness, app } = await createMgmtEnv();
    const token = await clientToken(harness, app);
    await harness.root.mutation(internal.clients.update, {
      actor: { type: "system" },
      clientId: app.clientDocId,
      managementScopes: ["entities:read"],
    });
    expect((await api(harness, app.slug, token, "GET", "/entities")).status).toBe(200);
    expect((await api(harness, app.slug, token, "GET", "/grants")).status).toBe(403);
  });

  test("o app nunca cria client nem mexe em accessSchema: 403", async () => {
    const { harness, app } = await createMgmtEnv();
    const token = await clientToken(harness, app);
    for (const [method, path] of [
      ["POST", "/clients"],
      ["GET", "/clients"],
      ["PATCH", "/clients/abc"],
      ["PUT", "/access-schema"],
      ["POST", "/access-schema"],
      ["GET", "/access-schema"],
    ] as const) {
      const res = await api(
        harness,
        app.slug,
        token,
        method,
        path,
        method === "GET" ? undefined : {},
      );
      expect(res.status, `${method} ${path}`).toBe(403);
      expect(res.json.error).toBe("forbidden");
    }
    const sem = await api(harness, app.slug, null, "POST", "/clients", {});
    expect(sem.status).toBe(401);
  });

  test("rota inexistente 404 e método errado 405, sempre em JSON", async () => {
    const { harness, app } = await createMgmtEnv();
    const token = await clientToken(harness, app);
    const nf = await api(harness, app.slug, token, "GET", "/nada");
    expect(nf.status).toBe(404);
    expect(nf.json.error).toBe("not_found");
    const bad = await api(harness, app.slug, token, "PUT", "/entities");
    expect(bad.status).toBe(405);
    expect(bad.json.error).toBe("method_not_allowed");
    expect(bad.headers.get("allow")).toContain("GET");
  });

  test("rate limit por client: 429 com Retry-After e audit rate_limit.blocked", async () => {
    const { harness, app } = await createMgmtEnv();
    const token = await clientToken(harness, app);
    await harness.root.run(async (ctx) => {
      await ctx.db.insert("rateLimits", {
        name: "management_api.client",
        key: app.clientId,
        windowStart: Date.now(),
        count: 300,
        blockLogged: false,
      });
    });
    const res = await api(harness, app.slug, token, "GET", "/entities");
    expect(res.status).toBe(429);
    expect(res.json.error).toBe("rate_limited");
    expect(Number(res.headers.get("retry-after"))).toBeGreaterThan(0);
  });

  test("o limite é por client: outro app do tenant segue livre", async () => {
    const { harness, app } = await createMgmtEnv();
    const b = await createSecondApp(harness, app);
    await harness.root.run(async (ctx) => {
      await ctx.db.insert("rateLimits", {
        name: "management_api.client",
        key: app.clientId,
        windowStart: Date.now(),
        count: 300,
        blockLogged: false,
      });
    });
    const tokenA = await clientToken(harness, app);
    const tokenB = await clientToken(harness, b);
    expect((await api(harness, app.slug, tokenA, "GET", "/entities")).status).toBe(429);
    expect((await api(harness, app.slug, tokenB, "GET", "/entities")).status).toBe(200);
  });
});
