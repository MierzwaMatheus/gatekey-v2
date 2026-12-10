import { describe, expect, test } from "vitest";
import {
  base32Decode,
  base32Encode,
  buildOtpauthUri,
  generateTotpSecret,
  matchTotpStep,
  totpAt,
  totpStep,
} from "./totp";

// Segredo do apêndice B da RFC 6238 (SHA-1): ASCII "12345678901234567890".
const RFC_SECRET = new TextEncoder().encode("12345678901234567890");
const RFC_SECRET_B32 = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";

describe("base32 (RFC 4648)", () => {
  test("codifica e decodifica o segredo da RFC", () => {
    expect(base32Encode(RFC_SECRET)).toBe(RFC_SECRET_B32);
    expect(base32Decode(RFC_SECRET_B32)).toEqual(RFC_SECRET);
  });

  test("decodifica ignorando caixa, espaços e padding", () => {
    expect(base32Decode("gezd gnbv gy3t qojq gezd gnbv gy3t qojq==")).toEqual(RFC_SECRET);
  });

  test("recusa caractere fora do alfabeto", () => {
    expect(() => base32Decode("GEZ1")).toThrow();
  });
});

describe("TOTP (RFC 6238, SHA-1, 6 dígitos, 30 s)", () => {
  test.each([
    [59, "287082"],
    [1111111109, "081804"],
    [1111111111, "050471"],
    [1234567890, "005924"],
    [2000000000, "279037"],
    [20000000000, "353130"],
  ])("vetor da RFC em t=%i s gera %s", async (seconds, expected) => {
    expect(await totpAt(RFC_SECRET, totpStep(seconds * 1000))).toBe(expected);
  });

  test("passo é o tempo Unix dividido por 30 s", () => {
    expect(totpStep(0)).toBe(0);
    expect(totpStep(29_999)).toBe(0);
    expect(totpStep(30_000)).toBe(1);
  });

  test("aceita o código do passo atual e dos vizinhos (janela ±1) e devolve o passo", async () => {
    const now = 1111111111 * 1000;
    const step = totpStep(now);
    for (const delta of [-1, 0, 1]) {
      const code = await totpAt(RFC_SECRET, step + delta);
      expect(await matchTotpStep(RFC_SECRET, code, now)).toBe(step + delta);
    }
  });

  test("recusa código fora da janela, malformado ou errado", async () => {
    const now = 1111111111 * 1000;
    const step = totpStep(now);
    expect(await matchTotpStep(RFC_SECRET, await totpAt(RFC_SECRET, step - 2), now)).toBeNull();
    expect(await matchTotpStep(RFC_SECRET, await totpAt(RFC_SECRET, step + 2), now)).toBeNull();
    expect(await matchTotpStep(RFC_SECRET, "12345", now)).toBeNull();
    expect(await matchTotpStep(RFC_SECRET, "abcdef", now)).toBeNull();
    const right = await totpAt(RFC_SECRET, step);
    const wrong = right === "000000" ? "000001" : "000000";
    expect(await matchTotpStep(RFC_SECRET, wrong, now)).toBeNull();
  });

  test("aceita código com espaço no meio (como os apps mostram)", async () => {
    const now = 59 * 1000;
    expect(await matchTotpStep(RFC_SECRET, "287 082", now)).toBe(totpStep(now));
  });
});

describe("segredo e otpauth URI", () => {
  test("segredo novo tem 20 bytes (160 bits) e não se repete", () => {
    const a = generateTotpSecret();
    const b = generateTotpSecret();
    expect(a).toHaveLength(20);
    expect(base32Encode(a)).not.toBe(base32Encode(b));
  });

  test("monta a otpauth URI do Key Uri Format com issuer e conta codificados", () => {
    const uri = buildOtpauthUri({
      issuer: "GateKey",
      account: "ana+teste@mmlo.app",
      secretBase32: RFC_SECRET_B32,
    });
    const url = new URL(uri);
    expect(url.protocol).toBe("otpauth:");
    expect(uri.startsWith("otpauth://totp/GateKey:ana%2Bteste%40mmlo.app?")).toBe(true);
    expect(url.searchParams.get("secret")).toBe(RFC_SECRET_B32);
    expect(url.searchParams.get("issuer")).toBe("GateKey");
    expect(url.searchParams.get("algorithm")).toBe("SHA1");
    expect(url.searchParams.get("digits")).toBe("6");
    expect(url.searchParams.get("period")).toBe("30");
  });
});
