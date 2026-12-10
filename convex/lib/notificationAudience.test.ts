import { describe, expect, test } from "vitest";
import { userMatchesAudience } from "./notificationAudience";

const grants = [
  { profile: "gerente", scopes: ["relatorios"] },
  { profile: "operador", scopes: [] as string[] },
];

describe("userMatchesAudience", () => {
  test("`all`: qualquer usuário com grant", () => {
    expect(userMatchesAudience({ kind: "all" }, "u1", grants)).toBe(true);
    expect(userMatchesAudience({ kind: "all" }, "u1", [])).toBe(false);
  });

  test("`users`: só os listados, e ainda com grant", () => {
    const a = { kind: "users" as const, userIds: ["u1"] };
    expect(userMatchesAudience(a, "u1", grants)).toBe(true);
    expect(userMatchesAudience(a, "u2", grants)).toBe(false);
    expect(userMatchesAudience(a, "u1", [])).toBe(false);
  });

  test("`grants`: perfil OU escopo bate com algum grant", () => {
    expect(
      userMatchesAudience({ kind: "grants", profiles: ["gerente"], scopes: [] }, "u1", grants),
    ).toBe(true);
    expect(
      userMatchesAudience({ kind: "grants", profiles: [], scopes: ["relatorios"] }, "u1", grants),
    ).toBe(true);
    expect(
      userMatchesAudience({ kind: "grants", profiles: ["admin"], scopes: ["x"] }, "u1", grants),
    ).toBe(false);
    expect(
      userMatchesAudience({ kind: "grants", profiles: ["admin"], scopes: [] }, "u1", []),
    ).toBe(false);
  });
});
