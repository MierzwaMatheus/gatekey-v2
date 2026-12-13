import { describe, expect, test } from "vitest";
import { userMatchesAudience } from "./notificationAudience";

const grants = [
  { profile: "gerente", permissions: ["relatorios"] },
  { profile: "operador", permissions: [] as string[] },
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

  test("`grants`: perfil OU permissão bate com algum grant", () => {
    expect(
      userMatchesAudience({ kind: "grants", profiles: ["gerente"], permissions: [] }, "u1", grants),
    ).toBe(true);
    expect(
      userMatchesAudience(
        { kind: "grants", profiles: [], permissions: ["relatorios"] },
        "u1",
        grants,
      ),
    ).toBe(true);
    expect(
      userMatchesAudience(
        { kind: "grants", profiles: ["admin"], permissions: ["x"] },
        "u1",
        grants,
      ),
    ).toBe(false);
    expect(
      userMatchesAudience({ kind: "grants", profiles: ["admin"], permissions: [] }, "u1", []),
    ).toBe(false);
  });

  test("`grants`: leitura legada (notificação ou grant ainda com scopes/modifiers)", () => {
    expect(
      userMatchesAudience({ kind: "grants", profiles: [], scopes: ["relatorios"] }, "u1", grants),
    ).toBe(true);
    expect(
      userMatchesAudience({ kind: "grants", profiles: [], permissions: ["homologa"] }, "u1", [
        { profile: "gerente", scopes: ["relatorios"], modifiers: ["homologa"] },
      ]),
    ).toBe(true);
  });
});
