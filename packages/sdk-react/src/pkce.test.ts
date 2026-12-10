import { describe, expect, it } from "vitest";
import {
  base64UrlEncode,
  computeCodeChallengeS256,
  createAuthState,
  createPkcePair,
  generateRandomString,
} from "./pkce";

describe("pkce", () => {
  it("codifica bytes em base64url sem padding nem +/", () => {
    const bytes = new Uint8Array([0xfb, 0xff, 0xfe]);
    expect(base64UrlEncode(bytes)).toBe("-__-");
  });

  it("gera strings aleatórias URL-safe com comprimento >= 43 para PKCE", () => {
    const a = generateRandomString(32);
    const b = generateRandomString(32);
    expect(a).not.toBe(b);
    expect(a.length).toBeGreaterThanOrEqual(43);
    expect(a).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it("calcula code_challenge S256 conforme vetor da RFC 7636 Appendix B", async () => {
    const verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
    const expected = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";
    await expect(computeCodeChallengeS256(verifier)).resolves.toBe(expected);
  });

  it("cria par PKCE S256 válido com verifier de 43-128 chars", async () => {
    const pair = await createPkcePair();
    expect(pair.codeChallengeMethod).toBe("S256");
    expect(pair.codeVerifier.length).toBeGreaterThanOrEqual(43);
    expect(pair.codeVerifier.length).toBeLessThanOrEqual(128);
    expect(pair.codeChallenge).toBe(await computeCodeChallengeS256(pair.codeVerifier));
  });

  it("gera state e nonce distintos e não vazios", () => {
    const first = createAuthState();
    const second = createAuthState();
    expect(first.state).toMatch(/^[A-Za-z0-9_-]{20,}$/);
    expect(first.nonce).toMatch(/^[A-Za-z0-9_-]{20,}$/);
    expect(first.state).not.toBe(first.nonce);
    expect(first.state).not.toBe(second.state);
    expect(first.nonce).not.toBe(second.nonce);
  });
});
