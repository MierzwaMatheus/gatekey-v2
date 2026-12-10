import { describe, expect, it } from "vitest";
import { evaluateAccess, extractAccessFromClaims } from "./access";

const SAMPLE_CLAIMS: Record<string, unknown> = {
  gv: 2,
  access: {
    profiles: ["gerente"],
    scopes: ["pedidos:escrever", "pedidos:ler"],
    modifiers: ["pode_estornar"],
  },
  roles: ["gerente"],
  grants: [
    {
      profile: "gerente",
      scopes: ["pedidos:escrever", "pedidos:ler"],
      modifiers: ["pode_estornar"],
      dimensions: {
        unidade: { id: "loja-sp", type: "loja", name: "Loja SP" },
      },
    },
    {
      profile: "gerente",
      scopes: ["pedidos:ler"],
      modifiers: [],
      dimensions: {
        unidade: { id: "loja-rj", type: "loja", name: "Loja RJ" },
      },
    },
  ],
};

describe("access", () => {
  it("extrai gv, access, roles e grants do token no formato de docs/token.md", () => {
    const parsed = extractAccessFromClaims(SAMPLE_CLAIMS);
    expect(parsed.gv).toBe(2);
    expect(parsed.roles).toEqual(["gerente"]);
    expect(parsed.access.profiles).toEqual(["gerente"]);
    expect(parsed.access.scopes).toEqual(["pedidos:escrever", "pedidos:ler"]);
    expect(parsed.access.modifiers).toEqual(["pode_estornar"]);
    expect(parsed.grants).toHaveLength(2);
    expect(parsed.grants[0]?.dimensions.unidade?.id).toBe("loja-sp");
  });

  it("avalia can() combinando perfil, escopo e dimensão no mesmo grant", () => {
    const parsed = extractAccessFromClaims(SAMPLE_CLAIMS);

    expect(evaluateAccess(parsed, "gerente")).toBe(true);
    expect(evaluateAccess(parsed, "admin")).toBe(false);

    // Em loja-sp tem pedidos:escrever e pode_estornar
    expect(
      evaluateAccess(parsed, "gerente", {
        scope: "pedidos:escrever",
        dimension: { unidade: "loja-sp" },
      }),
    ).toBe(true);

    // Em loja-rj só tem pedidos:ler (não pode cruzar escopo de um grant com dimensão de outro!)
    expect(
      evaluateAccess(parsed, "gerente", {
        scope: "pedidos:escrever",
        dimension: { unidade: "loja-rj" },
      }),
    ).toBe(false);

    expect(
      evaluateAccess(parsed, "gerente", {
        scope: "pedidos:ler",
        dimension: { unidade: "loja-rj" },
      }),
    ).toBe(true);

    // Suporta também formato { key, id } para dimensão única
    expect(
      evaluateAccess(parsed, "gerente", {
        scope: "pedidos:ler",
        dimension: { key: "unidade", id: "loja-rj" },
      }),
    ).toBe(true);

    // Modificador respeita o grant
    expect(
      evaluateAccess(parsed, "gerente", {
        modifier: "pode_estornar",
        dimension: { unidade: "loja-sp" },
      }),
    ).toBe(true);
    expect(
      evaluateAccess(parsed, "gerente", {
        modifier: "pode_estornar",
        dimension: { unidade: "loja-rj" },
      }),
    ).toBe(false);
  });

  it("permite checar escopo sem fixar perfil quando profile é omitido", () => {
    const parsed = extractAccessFromClaims(SAMPLE_CLAIMS);
    expect(evaluateAccess(parsed, undefined, { scope: "pedidos:escrever" })).toBe(true);
    expect(evaluateAccess(parsed, undefined, { scope: "financeiro:fechar" })).toBe(false);
  });

  it("usa fallback de access/roles quando token é reduzido (gk_truncated, sem grants) e recusa checagem de dimensão", () => {
    const reduced = extractAccessFromClaims({
      gv: 3,
      gk_truncated: true,
      access: {
        profiles: ["gerente"],
        scopes: ["pedidos:ler"],
        modifiers: [],
      },
    });

    expect(reduced.roles).toEqual(["gerente"]);
    expect(evaluateAccess(reduced, "gerente")).toBe(true);
    expect(evaluateAccess(reduced, "gerente", { scope: "pedidos:ler" })).toBe(true);
    expect(evaluateAccess(reduced, "gerente", { scope: "pedidos:escrever" })).toBe(false);
    expect(
      evaluateAccess(reduced, "gerente", {
        scope: "pedidos:ler",
        dimension: { unidade: "loja-sp" },
      }),
    ).toBe(false);
  });
});
