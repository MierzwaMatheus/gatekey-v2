// @vitest-environment node
import { exportJWK, generateKeyPair, SignJWT, type JWK } from "jose";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { GateKeyLogoutTokenError, isTokenRevoked, verifyLogoutToken } from "./server";

const ISSUER = "https://auth.mmlo.app/t/mmlo";
const CLIENT_ID = "tucano";
const EVENT = "http://schemas.openid.net/event/backchannel-logout";

let privateKey: CryptoKey;
let otherPrivateKey: CryptoKey;
let jwks: { keys: JWK[] };
let urlCounter = 0;

beforeAll(async () => {
  const pair = await generateKeyPair("RS256");
  const other = await generateKeyPair("RS256");
  privateKey = pair.privateKey;
  otherPrivateKey = other.privateKey;
  jwks = { keys: [{ ...(await exportJWK(pair.publicKey)), kid: "k1", alg: "RS256", use: "sig" }] };
});

afterEach(() => vi.unstubAllGlobals());

/** Cada teste usa uma URL de JWKS própria, porque o SDK guarda o JWKS em cache por URL. */
function stubJwks(keys = jwks) {
  const url = `https://auth.mmlo.app/t/mmlo/jwks?case=${urlCounter++}`;
  const fetchMock = vi.fn<(url: string) => Promise<Response>>(async () => Response.json(keys));
  vi.stubGlobal("fetch", fetchMock);
  return { url, fetchMock };
}

type Over = {
  key?: CryptoKey;
  kid?: string;
  typ?: string;
  alg?: string;
  claims?: Record<string, unknown>;
  drop?: string[];
  iss?: string;
  aud?: string;
  exp?: number | string;
  iat?: number;
};

async function logoutToken(over: Over = {}) {
  const claims: Record<string, unknown> = {
    sub: "user_1",
    gv: 4,
    jti: "jti_1",
    events: { [EVENT]: {} },
    ...over.claims,
  };
  for (const d of over.drop ?? []) delete claims[d];
  const jwt = new SignJWT(claims)
    .setProtectedHeader({
      alg: over.alg ?? "RS256",
      kid: over.kid ?? "k1",
      typ: over.typ ?? "logout+jwt",
    })
    .setIssuer(over.iss ?? ISSUER)
    .setAudience(over.aud ?? CLIENT_ID)
    .setIssuedAt(over.iat)
    .setExpirationTime(over.exp ?? "2m");
  return await jwt.sign(over.key ?? privateKey);
}

describe("verifyLogoutToken", () => {
  it("aceita o token do GateKey e devolve sub, gv, iat e jti", async () => {
    const { url } = stubJwks();
    const token = await logoutToken({ iat: 1_700_000_000, exp: 1_900_000_000 });
    const out = await verifyLogoutToken({
      token,
      issuer: ISSUER,
      clientId: CLIENT_ID,
      jwksUrl: url,
    });
    expect(out).toEqual({ sub: "user_1", gv: 4, iat: 1_700_000_000, jti: "jti_1" });
  });

  it("usa <issuer>/jwks quando jwksUrl não vem", async () => {
    const { fetchMock } = stubJwks();
    // Mesmo issuer de outro teste pode já estar em cache; o que importa é a URL pedida.
    const issuer = `https://auth.example.com/t/novo-${urlCounter}`;
    const token = await logoutToken({ iss: issuer });
    await verifyLogoutToken({ token, issuer: `${issuer}/`, clientId: CLIENT_ID });
    expect(String(fetchMock.mock.calls[0]![0])).toBe(`${issuer}/jwks`);
  });

  const bad: Array<[string, Over]> = [
    ["assinatura de outra chave", { key: undefined, claims: {} }],
    ["issuer errado", { iss: "https://evil.example.com/t/x" }],
    ["audience de outro app", { aud: "outro-app" }],
    ["vencido", { iat: 1_000, exp: 1_060 }],
    ["typ de access token", { typ: "at+jwt" }],
    ["sem o evento de logout", { claims: { events: {} } }],
    ["evento de outro tipo", { claims: { events: { "http://x/other": {} } } }],
    ["com nonce", { claims: { nonce: "abc" } }],
    ["sem sub", { drop: ["sub"] }],
    ["sem gv", { drop: ["gv"] }],
    ["gv que não é número", { claims: { gv: "4" } }],
    ["sem jti", { drop: ["jti"] }],
    ["kid desconhecido", { kid: "k-desconhecido" }],
  ];
  for (const [name, over] of bad) {
    it(`recusa: ${name}`, async () => {
      const { url } = stubJwks();
      const o = name.startsWith("assinatura") ? { ...over, key: otherPrivateKey } : over;
      const token = await logoutToken(o);
      await expect(
        verifyLogoutToken({ token, issuer: ISSUER, clientId: CLIENT_ID, jwksUrl: url }),
      ).rejects.toBeInstanceOf(GateKeyLogoutTokenError);
    });
  }

  it("recusa lixo que nem é JWT", async () => {
    const { url } = stubJwks();
    await expect(
      verifyLogoutToken({ token: "abc", issuer: ISSUER, clientId: CLIENT_ID, jwksUrl: url }),
    ).rejects.toMatchObject({ code: "INVALID_LOGOUT_TOKEN" });
  });

  it("recusa alg none (token não assinado)", async () => {
    const { url } = stubJwks();
    const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
    const now = Math.floor(Date.now() / 1000);
    const token = `${b64({ alg: "none", typ: "logout+jwt" })}.${b64({
      iss: ISSUER,
      aud: CLIENT_ID,
      sub: "u",
      gv: 1,
      jti: "j",
      iat: now,
      exp: now + 60,
      events: { [EVENT]: {} },
    })}.`;
    await expect(
      verifyLogoutToken({ token, issuer: ISSUER, clientId: CLIENT_ID, jwksUrl: url }),
    ).rejects.toBeInstanceOf(GateKeyLogoutTokenError);
  });
});

describe("isTokenRevoked", () => {
  const revocation = { gv: 5, revokedAt: 2_000_000 };

  it("recusa token com gv menor que o gravado", () => {
    expect(isTokenRevoked({ tokenGv: 4, tokenIat: 1 }, revocation)).toBe(true);
    expect(isTokenRevoked({ tokenGv: 0, tokenIat: 1 }, revocation)).toBe(true);
  });

  it("aceita token com gv igual ou maior (reativação gera gv maior)", () => {
    expect(isTokenRevoked({ tokenGv: 5, tokenIat: 1 }, revocation)).toBe(false);
    expect(isTokenRevoked({ tokenGv: 6, tokenIat: 1 }, revocation)).toBe(false);
  });

  it("sem revogação gravada, nada é recusado", () => {
    expect(isTokenRevoked({ tokenGv: 1, tokenIat: 1 }, null)).toBe(false);
    expect(isTokenRevoked({ tokenGv: 1, tokenIat: 1 }, undefined)).toBe(false);
  });

  it("token sem gv: vale o iat contra revokedAt (segundos contra milissegundos)", () => {
    expect(isTokenRevoked({ tokenGv: null, tokenIat: 1_999 }, revocation)).toBe(true);
    expect(isTokenRevoked({ tokenGv: null, tokenIat: 2_001 }, revocation)).toBe(false);
  });

  it("token sem gv e sem iat é recusado", () => {
    expect(isTokenRevoked({ tokenGv: null, tokenIat: null }, revocation)).toBe(true);
    expect(isTokenRevoked({}, revocation)).toBe(true);
  });
});
