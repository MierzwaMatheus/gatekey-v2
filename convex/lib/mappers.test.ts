import { describe, expect, test } from "vitest";
import { ConvexError } from "convex/values";
import { assertMappers, isMapperAllowed, RESERVED_CLAIMS } from "./mappers";
import type { Mapper } from "./validators";

function errorOf(fn: () => void): { code: string; message: string } {
  try {
    fn();
  } catch (err) {
    if (err instanceof ConvexError) return err.data as { code: string; message: string };
    throw err;
  }
  throw new Error("esperava erro");
}

describe("RESERVED_CLAIMS", () => {
  test("inclui gv, iss, aud, sub, exp, iat e jti", () => {
    for (const claim of ["gv", "iss", "aud", "sub", "exp", "iat", "jti"]) {
      expect(RESERVED_CLAIMS.has(claim)).toBe(true);
    }
  });
});

describe("assertMappers", () => {
  test("aceita um conjunto válido de cada tipo", () => {
    const mappers: Mapper[] = [
      { kind: "block", block: "grants", enabled: false },
      { kind: "block", block: "roles", enabled: true, targets: ["id_token", "userinfo"] },
      { kind: "rename", from: "roles", to: "perfis" },
      { kind: "flattenGrants", claim: "unidades", template: "{profile}:{dimension.unidade}" },
      { kind: "flattenGrants", claim: "app.lojas", template: "{dimension.loja.name}" },
      { kind: "fixedClaim", claim: "tier", value: { plano: "pro", nivel: 2 } },
      { kind: "userAttribute", claim: "departamento", path: "metadata.departamento" },
      { kind: "preset", preset: "keycloak", targets: ["access_token", "id_token"] },
    ];
    expect(() => assertMappers(mappers)).not.toThrow();
  });

  test.each(["gv", "iss", "aud", "sub", "exp", "iat", "jti"])(
    "recusa mapper que cria, renomeia ou sobrescreve %s",
    (claim) => {
      const attempts: Mapper[] = [
        { kind: "fixedClaim", claim, value: 1 },
        { kind: "rename", from: claim, to: "x" },
        { kind: "rename", from: "roles", to: claim },
        { kind: "flattenGrants", claim, template: "{profile}" },
        { kind: "userAttribute", claim, path: "metadata.x" },
        { kind: "fixedClaim", claim: `${claim}.dentro`, value: 1 },
      ];
      for (const m of attempts) {
        const err = errorOf(() => assertMappers([m]));
        expect(err.code).toBe("RESERVED_CLAIM");
        expect(err.message).toContain(`"${claim}"`);
      }
    },
  );

  test("a mensagem diz qual mapper está errado", () => {
    const err = errorOf(() =>
      assertMappers([
        { kind: "fixedClaim", claim: "ok", value: 1 },
        { kind: "rename", from: "roles", to: "" },
      ]),
    );
    expect(err.code).toBe("INVALID_MAPPER");
    expect(err.message).toMatch(/Mapper 2 \(rename\)/);
  });

  test.each(["", "a..b", ".a", "a.", "__proto__", "x.constructor", "tem espaço", "a".repeat(65)])(
    "recusa nome de claim inválido %j",
    (claim) => {
      expect(errorOf(() => assertMappers([{ kind: "fixedClaim", claim, value: 1 }])).code).toBe(
        "INVALID_MAPPER",
      );
    },
  );

  test("rename com origem igual ao destino é recusado", () => {
    expect(errorOf(() => assertMappers([{ kind: "rename", from: "roles", to: "roles" }])).code).toBe(
      "INVALID_MAPPER",
    );
  });

  test.each([
    ["sem marcador", "fixo"],
    ["marcador desconhecido", "{perfil}"],
    ["dimensão sem nome", "{dimension.}"],
    ["campo de dimensão desconhecido", "{dimension.loja.cnpj}"],
    ["chave sem fechar", "{profile"],
  ])("recusa molde de flattenGrants: %s", (_label, template) => {
    const err = errorOf(() =>
      assertMappers([{ kind: "flattenGrants", claim: "lista", template }]),
    );
    expect(err.code).toBe("INVALID_MAPPER");
    expect(err.message).toContain("molde");
  });

  test("aceita os campos de dimensão id, externalId, name e type", () => {
    expect(() =>
      assertMappers([
        {
          kind: "flattenGrants",
          claim: "lista",
          template:
            "{profile}|{dimension.loja}|{dimension.loja.id}|{dimension.loja.externalId}|{dimension.loja.name}|{dimension.loja.type}",
        },
      ]),
    ).not.toThrow();
  });

  test("userAttribute exige caminho dentro de metadata", () => {
    for (const path of ["departamento", "metadata", "metadata.", "metadata..x", "email"]) {
      const err = errorOf(() => assertMappers([{ kind: "userAttribute", claim: "d", path }]));
      expect(err.code).toBe("INVALID_MAPPER");
      expect(err.message).toContain("metadata.");
    }
  });

  test("fixedClaim recusa valor grande demais ou vazio", () => {
    expect(
      errorOf(() => assertMappers([{ kind: "fixedClaim", claim: "x", value: "a".repeat(3000) }]))
        .code,
    ).toBe("INVALID_MAPPER");
    expect(
      errorOf(() => assertMappers([{ kind: "fixedClaim", claim: "x", value: undefined }])).code,
    ).toBe("INVALID_MAPPER");
  });

  test("targets não pode ser vazio nem repetir", () => {
    expect(
      errorOf(() => assertMappers([{ kind: "fixedClaim", claim: "x", value: 1, targets: [] }]))
        .code,
    ).toBe("INVALID_MAPPER");
    expect(
      errorOf(() =>
        assertMappers([
          { kind: "fixedClaim", claim: "x", value: 1, targets: ["userinfo", "userinfo"] },
        ]),
      ).code,
    ).toBe("INVALID_MAPPER");
  });

  test("limita a quantidade de mappers", () => {
    const many: Mapper[] = Array.from({ length: 51 }, (_, i) => ({
      kind: "fixedClaim",
      claim: `c${i}`,
      value: i,
    }));
    expect(errorOf(() => assertMappers(many)).code).toBe("INVALID_MAPPER");
  });
});

describe("isMapperAllowed", () => {
  test("é falso para mapper que a validação recusaria", () => {
    expect(isMapperAllowed({ kind: "fixedClaim", claim: "sub", value: "x" })).toBe(false);
    expect(isMapperAllowed({ kind: "rename", from: "roles", to: "exp" })).toBe(false);
    expect(isMapperAllowed({ kind: "fixedClaim", claim: "tier", value: "pro" })).toBe(true);
  });
});
