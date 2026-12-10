import { describe, expect, test } from "vitest";
import { normalizeEmail } from "./emails";

describe("normalizeEmail", () => {
  test("minúsculas e sem espaços nas pontas", () => {
    expect(normalizeEmail("  Ana.Souza@Exemplo.COM ")).toBe("ana.souza@exemplo.com");
  });

  test.each(["", "sem-arroba", "a@b", "a b@c.com", "@c.com", "a@@c.com"])(
    "recusa %j",
    (email) => {
      expect(() => normalizeEmail(email)).toThrow(/INVALID_EMAIL/);
    },
  );
});
