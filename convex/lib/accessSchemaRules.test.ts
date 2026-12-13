import { describe, expect, test } from "vitest";
import { validateAccessSchema, type AccessSchemaInput } from "./accessSchemaRules";

/** Exemplo do InSkills: cadeia gestor → editor → homologacao. */
const base: AccessSchemaInput = {
  profiles: [
    { key: "root", dimensions: [] },
    {
      key: "acesso",
      dimensions: [],
      permissions: ["homologacao", "editor", "gestor"],
      defaultPermissions: ["homologacao"],
    },
  ],
  permissions: [
    { key: "homologacao", description: "Vê homologação" },
    { key: "editor", requires: "homologacao" },
    { key: "gestor", requires: "editor" },
  ],
  dimensions: [],
};

const withPermissions = (permissions: AccessSchemaInput["permissions"]) => ({
  ...base,
  profiles: [{ key: "root", dimensions: [] }],
  permissions,
});

describe("validateAccessSchema: permissões", () => {
  test("aceita a cadeia gestor → editor → homologacao", () => {
    expect(() => validateAccessSchema(base)).not.toThrow();
  });

  test("recusa key repetida", () => {
    expect(() => validateAccessSchema(withPermissions([{ key: "a" }, { key: "a" }]))).toThrow(
      /DUPLICATE_KEY/,
    );
  });

  test("recusa requires para permissão inexistente", () => {
    expect(() =>
      validateAccessSchema(withPermissions([{ key: "editor", requires: "homologacao" }])),
    ).toThrow(/INVALID_REQUIRES/);
  });

  test("recusa requires apontando para si mesma", () => {
    expect(() => validateAccessSchema(withPermissions([{ key: "a", requires: "a" }]))).toThrow(
      /REQUIRES_CYCLE/,
    );
  });

  test("recusa ciclo em requires", () => {
    expect(() =>
      validateAccessSchema(
        withPermissions([
          { key: "a", requires: "c" },
          { key: "b", requires: "a" },
          { key: "c", requires: "b" },
        ]),
      ),
    ).toThrow(/REQUIRES_CYCLE/);
  });

  test("recusa permissão do perfil que o schema não tem", () => {
    expect(() =>
      validateAccessSchema({
        ...base,
        profiles: [{ key: "acesso", dimensions: [], permissions: ["homologacao", "admin"] }],
      }),
    ).toThrow(/UNKNOWN_PERMISSION/);
  });

  test("recusa permissão padrão que o schema não tem", () => {
    expect(() =>
      validateAccessSchema({
        ...base,
        profiles: [{ key: "acesso", dimensions: [], defaultPermissions: ["admin"] }],
      }),
    ).toThrow(/UNKNOWN_PERMISSION/);
  });

  test("recusa permissão padrão fora das aceitas pelo perfil", () => {
    expect(() =>
      validateAccessSchema({
        ...base,
        profiles: [
          {
            key: "acesso",
            dimensions: [],
            permissions: ["homologacao"],
            defaultPermissions: ["editor"],
          },
        ],
      }),
    ).toThrow(/DEFAULT_NOT_ACCEPTED/);
  });

  test("perfil sem lista de aceitas (ou com lista vazia) aceita qualquer padrão do schema", () => {
    for (const permissions of [undefined, []]) {
      expect(() =>
        validateAccessSchema({
          ...base,
          profiles: [
            { key: "acesso", dimensions: [], permissions, defaultPermissions: ["gestor"] },
          ],
        }),
      ).not.toThrow();
    }
  });
});
