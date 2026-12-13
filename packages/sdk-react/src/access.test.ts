import { describe, expect, it } from "vitest";
import { evaluateAccess, extractAccessFromClaims } from "./access";

const SAMPLE_CLAIMS: Record<string, unknown> = {
  gv: 2,
  access: {
    profiles: ["gerente"],
    permissions: ["pedidos:escrever", "pedidos:ler", "pode_estornar"],
  },
  roles: ["gerente"],
  grants: [
    {
      profile: "gerente",
      permissions: ["pedidos:escrever", "pedidos:ler", "pode_estornar"],
      dimensions: {
        unidade: { id: "loja-sp", type: "loja", name: "Loja SP" },
      },
    },
    {
      profile: "gerente",
      permissions: ["pedidos:ler"],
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
    expect(parsed.access.permissions).toEqual(["pedidos:escrever", "pedidos:ler", "pode_estornar"]);
    expect(parsed.grants).toHaveLength(2);
    expect(parsed.grants[0]?.permissions).toEqual([
      "pedidos:escrever",
      "pedidos:ler",
      "pode_estornar",
    ]);
    expect(parsed.grants[0]?.dimensions.unidade?.id).toBe("loja-sp");
  });

  it("deriva access.permissions dos grants quando o bloco access não as traz", () => {
    const parsed = extractAccessFromClaims({
      grants: [
        { profile: "gerente", permissions: ["b", "a"], dimensions: {} },
        { profile: "gerente", permissions: ["a", "c"], dimensions: {} },
      ],
    });
    expect(parsed.access.permissions).toEqual(["a", "b", "c"]);
  });

  it("ignora os campos antigos scopes e modifiers (virada sem compatibilidade)", () => {
    const parsed = extractAccessFromClaims({
      access: { profiles: ["gerente"], scopes: ["pedidos:ler"], modifiers: ["pode_estornar"] },
      grants: [
        {
          profile: "gerente",
          scopes: ["pedidos:ler"],
          modifiers: ["pode_estornar"],
          dimensions: {},
        },
      ],
    });
    expect(parsed.access.permissions).toEqual([]);
    expect(parsed.grants[0]?.permissions).toEqual([]);
    expect(evaluateAccess(parsed, "gerente", { permission: "pedidos:ler" })).toBe(false);
  });

  it("avalia can() combinando perfil, permissão e dimensão no mesmo grant", () => {
    const parsed = extractAccessFromClaims(SAMPLE_CLAIMS);

    expect(evaluateAccess(parsed, "gerente")).toBe(true);
    expect(evaluateAccess(parsed, "admin")).toBe(false);

    // Em loja-sp tem pedidos:escrever e pode_estornar
    expect(
      evaluateAccess(parsed, "gerente", {
        permission: "pedidos:escrever",
        dimension: { unidade: "loja-sp" },
      }),
    ).toBe(true);

    // Em loja-rj só tem pedidos:ler (não pode cruzar permissão de um grant com dimensão de outro!)
    expect(
      evaluateAccess(parsed, "gerente", {
        permission: "pedidos:escrever",
        dimension: { unidade: "loja-rj" },
      }),
    ).toBe(false);

    expect(
      evaluateAccess(parsed, "gerente", {
        permission: "pedidos:ler",
        dimension: { unidade: "loja-rj" },
      }),
    ).toBe(true);

    // Suporta também formato { key, id } para dimensão única
    expect(
      evaluateAccess(parsed, "gerente", {
        permission: "pedidos:ler",
        dimension: { key: "unidade", id: "loja-rj" },
      }),
    ).toBe(true);

    expect(
      evaluateAccess(parsed, "gerente", {
        permission: "pode_estornar",
        dimension: { unidade: "loja-sp" },
      }),
    ).toBe(true);
    expect(
      evaluateAccess(parsed, "gerente", {
        permission: "pode_estornar",
        dimension: { unidade: "loja-rj" },
      }),
    ).toBe(false);
  });

  it("permite checar permissão sem fixar perfil quando profile é omitido", () => {
    const parsed = extractAccessFromClaims(SAMPLE_CLAIMS);
    expect(evaluateAccess(parsed, undefined, { permission: "pedidos:escrever" })).toBe(true);
    expect(evaluateAccess(parsed, undefined, { permission: "financeiro:fechar" })).toBe(false);
  });

  it("usa fallback de access/roles quando token é reduzido (gk_truncated, sem grants) e recusa checagem de dimensão", () => {
    const reduced = extractAccessFromClaims({
      gv: 3,
      gk_truncated: true,
      access: {
        profiles: ["gerente"],
        permissions: ["pedidos:ler"],
      },
    });

    expect(reduced.roles).toEqual(["gerente"]);
    expect(evaluateAccess(reduced, "gerente")).toBe(true);
    expect(evaluateAccess(reduced, "gerente", { permission: "pedidos:ler" })).toBe(true);
    expect(evaluateAccess(reduced, "gerente", { permission: "pedidos:escrever" })).toBe(false);
    expect(
      evaluateAccess(reduced, "gerente", {
        permission: "pedidos:ler",
        dimension: { unidade: "loja-sp" },
      }),
    ).toBe(false);
  });
});
