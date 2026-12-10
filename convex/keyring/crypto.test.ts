import { decodeProtectedHeader } from "jose";
import { afterEach, describe, expect, test, vi } from "vitest";
import {
  decryptPrivateKey,
  generateSigningKey,
  loadKeyEncryptionKey,
  signWithPrivateKey,
  verifyWithPublicKeys,
} from "./crypto";

const KEK = "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8"; // 32 bytes base64url

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("loadKeyEncryptionKey", () => {
  test("falha com mensagem clara quando a env não existe", async () => {
    vi.stubEnv("GATEKEY_KEY_ENCRYPTION_KEY", "");
    await expect(loadKeyEncryptionKey()).rejects.toThrow(/GATEKEY_KEY_ENCRYPTION_KEY/);
  });

  test("recusa chave que não tem 32 bytes", async () => {
    vi.stubEnv("GATEKEY_KEY_ENCRYPTION_KEY", "AAECAwQF");
    await expect(loadKeyEncryptionKey()).rejects.toThrow(/32 bytes/);
  });
});

describe("generateSigningKey", () => {
  test("gera RS256 com kid, JWK público sem parte privada e privada cifrada", async () => {
    vi.stubEnv("GATEKEY_KEY_ENCRYPTION_KEY", KEK);
    const key = await generateSigningKey();

    expect(key.alg).toBe("RS256");
    expect(key.kid).toMatch(/^[A-Za-z0-9_-]{16,}$/);
    expect(key.publicJwk).toMatchObject({
      kty: "RSA",
      kid: key.kid,
      alg: "RS256",
      use: "sig",
    });
    expect(key.publicJwk).not.toHaveProperty("d");
    expect(JSON.stringify(key.encryptedPrivateKey)).not.toContain('"d"');

    const privateJwk = await decryptPrivateKey(key.kid, key.encryptedPrivateKey);
    expect(privateJwk).toHaveProperty("d");
  });

  test("a cifra fica presa ao kid (AAD): outro kid não decifra", async () => {
    vi.stubEnv("GATEKEY_KEY_ENCRYPTION_KEY", KEK);
    const key = await generateSigningKey();
    await expect(decryptPrivateKey("outro-kid", key.encryptedPrivateKey)).rejects.toThrow();
  });

  test("outra chave mestra não decifra", async () => {
    vi.stubEnv("GATEKEY_KEY_ENCRYPTION_KEY", KEK);
    const key = await generateSigningKey();
    vi.stubEnv("GATEKEY_KEY_ENCRYPTION_KEY", "HxwdGhsYGRYXFBUSExARDg8MDQoLCAkGBwQFAgMAAQ");
    await expect(decryptPrivateKey(key.kid, key.encryptedPrivateKey)).rejects.toThrow();
  });
});

describe("assinar e verificar", () => {
  test("assina com kid no header e verifica com o JWK público", async () => {
    vi.stubEnv("GATEKEY_KEY_ENCRYPTION_KEY", KEK);
    const key = await generateSigningKey();
    const privateJwk = await decryptPrivateKey(key.kid, key.encryptedPrivateKey);

    const token = await signWithPrivateKey(privateJwk, key.kid, key.alg, {
      payload: { roles: ["admin"] },
      issuer: "https://auth.example/t/acme",
      audience: "client-1",
      subject: "user-1",
      ttlSeconds: 300,
    });

    const header = decodeProtectedHeader(token);
    expect(header).toMatchObject({ alg: "RS256", kid: key.kid, typ: "JWT" });

    const result = await verifyWithPublicKeys(token, [key.publicJwk], {
      issuer: "https://auth.example/t/acme",
      audience: "client-1",
    });
    expect(result).toMatchObject({
      valid: true,
      kid: key.kid,
      payload: {
        roles: ["admin"],
        iss: "https://auth.example/t/acme",
        aud: "client-1",
        sub: "user-1",
      },
    });
  });

  test("claims reservadas vêm dos argumentos, não do payload", async () => {
    vi.stubEnv("GATEKEY_KEY_ENCRYPTION_KEY", KEK);
    const key = await generateSigningKey();
    const privateJwk = await decryptPrivateKey(key.kid, key.encryptedPrivateKey);
    const token = await signWithPrivateKey(privateJwk, key.kid, key.alg, {
      payload: { iss: "evil", aud: "evil", sub: "evil", exp: 1 },
      issuer: "https://auth.example/t/acme",
      audience: "client-1",
      subject: "user-1",
      ttlSeconds: 300,
    });
    const result = await verifyWithPublicKeys(token, [key.publicJwk], {
      issuer: "https://auth.example/t/acme",
      audience: "client-1",
    });
    expect(result.valid).toBe(true);
    if (result.valid) {
      expect(result.payload.sub).toBe("user-1");
      expect(result.payload.exp).toBeGreaterThan(Date.now() / 1000);
    }
  });

  test("recusa issuer ou audience diferentes e kid desconhecido", async () => {
    vi.stubEnv("GATEKEY_KEY_ENCRYPTION_KEY", KEK);
    const key = await generateSigningKey();
    const other = await generateSigningKey();
    const privateJwk = await decryptPrivateKey(key.kid, key.encryptedPrivateKey);
    const token = await signWithPrivateKey(privateJwk, key.kid, key.alg, {
      payload: {},
      issuer: "https://auth.example/t/acme",
      audience: "client-1",
      ttlSeconds: 300,
    });

    expect(
      await verifyWithPublicKeys(token, [key.publicJwk], {
        issuer: "https://auth.example/t/outro",
        audience: "client-1",
      }),
    ).toMatchObject({ valid: false });
    expect(
      await verifyWithPublicKeys(token, [key.publicJwk], {
        issuer: "https://auth.example/t/acme",
        audience: "client-2",
      }),
    ).toMatchObject({ valid: false });
    expect(
      await verifyWithPublicKeys(token, [other.publicJwk], {
        issuer: "https://auth.example/t/acme",
        audience: "client-1",
      }),
    ).toMatchObject({ valid: false, reason: "unknown_kid" });
    expect(
      await verifyWithPublicKeys("nao-e-jwt", [key.publicJwk], {
        issuer: "https://auth.example/t/acme",
        audience: "client-1",
      }),
    ).toMatchObject({ valid: false, reason: "malformed" });
  });
});
