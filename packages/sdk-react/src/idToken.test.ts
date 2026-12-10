import { exportJWK, generateKeyPair, SignJWT, type JSONWebKeySet } from "jose";
import { beforeAll, describe, expect, it } from "vitest";
import { verifyIdToken } from "./idToken";

const ISSUER = "https://auth.mmlo.app/t/mmlo";
const CLIENT_ID = "gk_test_client";

describe("verifyIdToken", () => {
  let privateKey: CryptoKey;
  let wrongPrivateKey: CryptoKey;
  let jwks: JSONWebKeySet;

  beforeAll(async () => {
    const pair = await generateKeyPair("RS256");
    privateKey = pair.privateKey;
    const publicJwk = await exportJWK(pair.publicKey);
    jwks = {
      keys: [{ ...publicJwk, kid: "key-1", use: "sig", alg: "RS256" }],
    };

    const other = await generateKeyPair("RS256");
    wrongPrivateKey = other.privateKey;
  });

  async function signToken(
    claims: Record<string, unknown>,
    options: { key?: CryptoKey; exp?: string | number; kid?: string } = {},
  ) {
    const builder = new SignJWT(claims)
      .setProtectedHeader({ alg: "RS256", kid: options.kid ?? "key-1" })
      .setIssuedAt();

    if (options.exp !== undefined) {
      builder.setExpirationTime(options.exp);
    } else {
      builder.setExpirationTime("5m");
    }

    return builder.sign(options.key ?? privateKey);
  }

  it("aceita id_token válido com assinatura, iss, aud, nonce e exp corretos", async () => {
    const token = await signToken({
      iss: ISSUER,
      aud: CLIENT_ID,
      sub: "user_123",
      nonce: "nonce-ok",
      email: "alice@mmlo.app",
      email_verified: true,
      name: "Alice",
    });

    const payload = await verifyIdToken(token, {
      issuer: ISSUER,
      clientId: CLIENT_ID,
      expectedNonce: "nonce-ok",
      jwks,
    });

    expect(payload.sub).toBe("user_123");
    expect(payload.email).toBe("alice@mmlo.app");
  });

  it("rejeita id_token com assinatura errada", async () => {
    const token = await signToken(
      {
        iss: ISSUER,
        aud: CLIENT_ID,
        sub: "user_123",
        nonce: "nonce-ok",
      },
      { key: wrongPrivateKey },
    );

    await expect(
      verifyIdToken(token, {
        issuer: ISSUER,
        clientId: CLIENT_ID,
        expectedNonce: "nonce-ok",
        jwks,
      }),
    ).rejects.toThrow(/assinatura|signature|invalid/i);
  });

  it("rejeita id_token com iss errado", async () => {
    const token = await signToken({
      iss: "https://auth.mmlo.app/t/outro-tenant",
      aud: CLIENT_ID,
      sub: "user_123",
      nonce: "nonce-ok",
    });

    await expect(
      verifyIdToken(token, {
        issuer: ISSUER,
        clientId: CLIENT_ID,
        expectedNonce: "nonce-ok",
        jwks,
      }),
    ).rejects.toThrow();
  });

  it("rejeita id_token com aud errado", async () => {
    const token = await signToken({
      iss: ISSUER,
      aud: "gk_outro_client",
      sub: "user_123",
      nonce: "nonce-ok",
    });

    await expect(
      verifyIdToken(token, {
        issuer: ISSUER,
        clientId: CLIENT_ID,
        expectedNonce: "nonce-ok",
        jwks,
      }),
    ).rejects.toThrow();
  });

  it("rejeita id_token com nonce errado ou ausente", async () => {
    const wrongNonce = await signToken({
      iss: ISSUER,
      aud: CLIENT_ID,
      sub: "user_123",
      nonce: "nonce-errado",
    });

    await expect(
      verifyIdToken(wrongNonce, {
        issuer: ISSUER,
        clientId: CLIENT_ID,
        expectedNonce: "nonce-esperado",
        jwks,
      }),
    ).rejects.toThrow(/nonce/i);

    const missingNonce = await signToken({
      iss: ISSUER,
      aud: CLIENT_ID,
      sub: "user_123",
    });

    await expect(
      verifyIdToken(missingNonce, {
        issuer: ISSUER,
        clientId: CLIENT_ID,
        expectedNonce: "nonce-esperado",
        jwks,
      }),
    ).rejects.toThrow(/nonce/i);
  });

  it("rejeita id_token expirado", async () => {
    const expiredAt = Math.floor(Date.now() / 1000) - 60;
    const token = await signToken(
      {
        iss: ISSUER,
        aud: CLIENT_ID,
        sub: "user_123",
        nonce: "nonce-ok",
      },
      { exp: expiredAt },
    );

    await expect(
      verifyIdToken(token, {
        issuer: ISSUER,
        clientId: CLIENT_ID,
        expectedNonce: "nonce-ok",
        jwks,
      }),
    ).rejects.toThrow(/exp/i);
  });
});
