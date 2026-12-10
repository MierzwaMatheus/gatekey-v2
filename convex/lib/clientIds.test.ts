import { describe, expect, test } from "vitest";
import { CLIENT_ID_FORMAT, generateClientId } from "./clientIds";

describe("generateClientId", () => {
  test("prefixo gk_ + 20 caracteres base62", () => {
    for (let i = 0; i < 50; i++) expect(generateClientId()).toMatch(CLIENT_ID_FORMAT);
    expect(CLIENT_ID_FORMAT.test("gk_abc")).toBe(false);
  });

  test("usa a fonte aleatória recebida", () => {
    expect(generateClientId(() => 0)).toBe("gk_" + "0".repeat(20));
    expect(generateClientId(() => 0.9999)).toBe("gk_" + "z".repeat(20));
  });
});
