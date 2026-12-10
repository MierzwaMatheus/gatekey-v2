import { convexTest } from "convex-test";
import { decodeProtectedHeader } from "jose";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { internal } from "../_generated/api";
import schema from "../schema";
import { modules } from "../test.setup";
import { generateSigningKey } from "./crypto";
import { DAY_MS, OVERLAP_MS, PREPUBLISH_LEAD_MS, ROTATION_INTERVAL_MS } from "./policy";

const KEK = "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8";
const T0 = Date.UTC(2027, 0, 1, 3, 0, 0);
const ISS = "https://auth.mmlo.app/t/acme";
const AUD = "client-1";

const signArgs = {
  payload: { roles: ["admin"] },
  issuer: ISS,
  audience: AUD,
  subject: "user-1",
  ttlSeconds: 300,
};

beforeEach(() => {
  vi.stubEnv("GATEKEY_KEY_ENCRYPTION_KEY", KEK);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(T0);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

async function jwksKids(t: ReturnType<typeof convexTest>) {
  const jwks = await t.query(internal.keyring.store.jwks, {});
  return jwks.keys.map((k) => k.kid);
}

async function keysByStatus(t: ReturnType<typeof convexTest>) {
  const keys = await t.query(internal.keyring.store.listKeys, {});
  return Object.fromEntries(keys.map((k) => [k.kid, k.status]));
}

describe("assinar e verificar", () => {
  test("assina com a chave ativa (bootstrap se não houver) e o kid vai no header", async () => {
    const t = convexTest(schema, modules);
    const signed = await t.action(internal.keyring.actions.sign, signArgs);

    const header = decodeProtectedHeader(signed.token);
    expect(header.alg).toBe("RS256");
    expect(header.kid).toBe(signed.kid);
    expect(await jwksKids(t)).toEqual([signed.kid]);
    expect(signed.expiresAt).toBe(T0 + 300_000);

    const result = await t.action(internal.keyring.actions.verify, {
      token: signed.token,
      issuer: ISS,
      audience: AUD,
    });
    expect(result).toMatchObject({
      valid: true,
      kid: signed.kid,
      payload: { sub: "user-1", roles: ["admin"], iss: ISS, aud: AUD },
    });
  });

  test("assinaturas seguidas reaproveitam a mesma chave", async () => {
    const t = convexTest(schema, modules);
    const a = await t.action(internal.keyring.actions.sign, signArgs);
    const b = await t.action(internal.keyring.actions.sign, signArgs);
    expect(a.kid).toBe(b.kid);
    expect(await jwksKids(t)).toHaveLength(1);
  });

  test("verificação recusa issuer de outro tenant", async () => {
    const t = convexTest(schema, modules);
    const signed = await t.action(internal.keyring.actions.sign, signArgs);
    const result = await t.action(internal.keyring.actions.verify, {
      token: signed.token,
      issuer: "https://auth.mmlo.app/t/outro",
      audience: AUD,
    });
    expect(result).toMatchObject({ valid: false, reason: "claim_invalid" });
  });

  test("recusa ttl maior que a vida máxima de token (a sobreposição não cobriria)", async () => {
    const t = convexTest(schema, modules);
    await expect(
      t.action(internal.keyring.actions.sign, {
        ...signArgs,
        ttlSeconds: 31 * 24 * 3600,
      }),
    ).rejects.toThrow(/ttlSeconds/);
    await expect(
      t.action(internal.keyring.actions.sign, { ...signArgs, ttlSeconds: 0 }),
    ).rejects.toThrow(/ttlSeconds/);
  });
});

describe("rotação com tempo simulado", () => {
  test("ciclo completo: bootstrap → próxima publicada → troca → aposentadoria", async () => {
    const t = convexTest(schema, modules);

    // Dia 0: bootstrap pelo cron.
    expect(await t.action(internal.keyring.actions.rotate, {})).toEqual({
      created: "active",
    });
    const [kidA] = await jwksKids(t);
    expect(kidA).toBeDefined();

    // Dia 1: nada a fazer.
    vi.setSystemTime(T0 + DAY_MS);
    expect(await t.action(internal.keyring.actions.rotate, {})).toEqual({
      created: null,
    });

    // Dia 83: a próxima chave é publicada, mas a antiga continua assinando.
    vi.setSystemTime(T0 + ROTATION_INTERVAL_MS - PREPUBLISH_LEAD_MS);
    expect(await t.action(internal.keyring.actions.rotate, {})).toEqual({
      created: "pending",
    });
    const statusD83 = await keysByStatus(t);
    const kidB = Object.keys(statusD83).find((k) => k !== kidA)!;
    expect(statusD83).toEqual({ [kidA!]: "active", [kidB]: "pending" });
    expect(await jwksKids(t)).toEqual(expect.arrayContaining([kidA, kidB]));

    const tokenA = await t.action(internal.keyring.actions.sign, {
      ...signArgs,
      ttlSeconds: 30 * 24 * 3600,
    });
    expect(tokenA.kid).toBe(kidA);

    // Dia 90: B passa a assinar, A fica em sobreposição e ainda verifica.
    vi.setSystemTime(T0 + ROTATION_INTERVAL_MS);
    await t.action(internal.keyring.actions.rotate, {});
    expect(await keysByStatus(t)).toEqual({
      [kidA!]: "overlap",
      [kidB]: "active",
    });
    expect(await jwksKids(t)).toEqual(expect.arrayContaining([kidA, kidB]));
    const tokenB = await t.action(internal.keyring.actions.sign, signArgs);
    expect(tokenB.kid).toBe(kidB);
    expect(
      await t.action(internal.keyring.actions.verify, {
        token: tokenA.token,
        issuer: ISS,
        audience: AUD,
      }),
    ).toMatchObject({ valid: true, kid: kidA });

    // Fim da sobreposição: A aposentada, fora do JWKS, sem parte privada.
    vi.setSystemTime(T0 + ROTATION_INTERVAL_MS + OVERLAP_MS);
    await t.action(internal.keyring.actions.rotate, {});
    expect(await keysByStatus(t)).toEqual({
      [kidA!]: "retired",
      [kidB]: "active",
    });
    expect(await jwksKids(t)).toEqual([kidB]);

    const rowA = await t.run(async (ctx) =>
      ctx.db
        .query("signingKeys")
        .withIndex("by_kid", (q) => q.eq("kid", kidA!))
        .unique(),
    );
    expect(rowA?.encryptedPrivateKey).toBeUndefined();
    expect(rowA?.retiredAt).toBe(T0 + ROTATION_INTERVAL_MS + OVERLAP_MS);

    // Token assinado pela aposentada deixa de verificar.
    expect(
      await t.action(internal.keyring.actions.verify, {
        token: tokenA.token,
        issuer: ISS,
        audience: AUD,
      }),
    ).toMatchObject({ valid: false, reason: "unknown_kid" });
  });

  test("JWKS contém ativa e sobreposição e não contém aposentada", async () => {
    const t = convexTest(schema, modules);
    await t.run(async (ctx) => {
      for (const [kid, status] of [
        ["k-active", "active"],
        ["k-overlap", "overlap"],
        ["k-retired", "retired"],
      ] as const) {
        await ctx.db.insert("signingKeys", {
          kid,
          alg: "RS256",
          publicJwk: { kty: "RSA", kid, alg: "RS256", use: "sig", n: "x", e: "AQAB" },
          status,
          createdAt: T0,
          activatesAt: T0,
        });
      }
    });
    const kids = await jwksKids(t);
    expect(kids).toEqual(expect.arrayContaining(["k-active", "k-overlap"]));
    expect(kids).not.toContain("k-retired");
  });

  test("bootstrap concorrente: só uma chave ativa sobrevive", async () => {
    const t = convexTest(schema, modules);
    const a = await generateSigningKey();
    const b = await generateSigningKey();
    expect(await t.mutation(internal.keyring.store.insertKey, a)).toBe(true);
    expect(await t.mutation(internal.keyring.store.insertKey, b)).toBe(false);
    expect(await jwksKids(t)).toEqual([a.kid]);
  });
});

describe("chave privada nunca em claro", () => {
  test("nem no banco nem no retorno de query", async () => {
    const t = convexTest(schema, modules);
    await t.action(internal.keyring.actions.rotate, {});
    vi.setSystemTime(T0 + ROTATION_INTERVAL_MS - PREPUBLISH_LEAD_MS);
    await t.action(internal.keyring.actions.rotate, {});

    const rows = await t.run(async (ctx) => ctx.db.query("signingKeys").collect());
    expect(rows).toHaveLength(2);
    const privateMembers = /"(d|p|q|dp|dq|qi)"\s*:/;
    for (const row of rows) {
      expect(JSON.stringify(row)).not.toMatch(privateMembers);
      expect(row.encryptedPrivateKey?.ciphertext).toMatch(/^[A-Za-z0-9_-]+$/);
      expect(row.publicJwk).not.toHaveProperty("d");
    }

    const jwks = await t.query(internal.keyring.store.jwks, {});
    const list = await t.query(internal.keyring.store.listKeys, {});
    for (const result of [jwks, list]) {
      const json = JSON.stringify(result);
      expect(json).not.toMatch(privateMembers);
      expect(json).not.toContain("encryptedPrivateKey");
      expect(json).not.toContain("ciphertext");
    }
  });
});

describe("cron", () => {
  test("rotação registrada para rodar todo dia", async () => {
    const { default: crons } = await import("../crons");
    const job = (crons as unknown as { crons: Record<string, unknown> }).crons[
      "rotate signing keys"
    ] as { name: string; schedule: { type: string } };
    expect(job.name).toBe("keyring/actions:rotate");
    expect(job.schedule.type).toBe("daily");
  });
});
