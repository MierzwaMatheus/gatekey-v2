import { describe, expect, test } from "vitest";
import { generateClientSecret, hashClientSecret, verifyClientSecret } from "./clientSecret";

describe("client secret", () => {
  test("gera secrets longos e diferentes", () => {
    const a = generateClientSecret();
    const b = generateClientSecret();
    expect(a).not.toBe(b);
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  test("hash é determinístico e não contém o secret", async () => {
    const s = generateClientSecret();
    const h = await hashClientSecret(s);
    expect(h).toBe(await hashClientSecret(s));
    expect(h).not.toContain(s);
  });

  test("verifica o secret certo e recusa o errado", async () => {
    const s = generateClientSecret();
    const h = await hashClientSecret(s);
    expect(await verifyClientSecret(s, h)).toBe(true);
    expect(await verifyClientSecret(s + "x", h)).toBe(false);
    expect(await verifyClientSecret("", h)).toBe(false);
  });
});
