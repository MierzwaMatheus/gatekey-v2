import { describe, expect, test } from "vitest";
import {
  profileAccepts,
  requiresChain,
  unacceptedPermissions,
  unmetRequires,
  validateAccessSchema,
  type AccessSchemaInput,
} from "./accessSchemaRules";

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
            {
              key: "acesso",
              dimensions: [],
              permissions,
              defaultPermissions: ["homologacao", "editor", "gestor"],
            },
          ],
        }),
      ).not.toThrow();
    }
  });
});

describe("validateAccessSchema: requires dentro do perfil", () => {
  test("recusa perfil que aceita uma permissão mas não a que ela exige (cadeia inteira)", () => {
    for (const permissions of [["gestor", "editor"], ["editor"], ["gestor", "homologacao"]]) {
      expect(() =>
        validateAccessSchema({
          ...base,
          profiles: [{ key: "acesso", dimensions: [], permissions }],
        }),
      ).toThrow(/PROFILE_REQUIRES_NOT_ACCEPTED/);
    }
  });

  test("perfil que aceita a cadeia inteira ou todas passa", () => {
    for (const permissions of [
      undefined,
      [],
      ["homologacao", "editor", "gestor"],
      ["homologacao"],
    ]) {
      expect(() =>
        validateAccessSchema({
          ...base,
          profiles: [{ key: "acesso", dimensions: [], permissions }],
        }),
      ).not.toThrow();
    }
  });

  test("recusa permissão marcada sem a que ela exige também marcada", () => {
    expect(() =>
      validateAccessSchema({
        ...base,
        profiles: [
          { key: "acesso", dimensions: [], defaultPermissions: ["homologacao", "gestor"] },
        ],
      }),
    ).toThrow(/DEFAULT_REQUIRES_UNMET/);
  });

  test("permissões marcadas com a cadeia completa passam", () => {
    expect(() =>
      validateAccessSchema({
        ...base,
        profiles: [
          {
            key: "acesso",
            dimensions: [],
            defaultPermissions: ["homologacao", "editor", "gestor"],
          },
        ],
      }),
    ).not.toThrow();
  });
});

describe("helpers de permissões", () => {
  const perms = base.permissions;

  test("requiresChain devolve a cadeia inteira, da mais próxima à mais distante", () => {
    expect(requiresChain(perms, "gestor")).toEqual(["editor", "homologacao"]);
    expect(requiresChain(perms, "editor")).toEqual(["homologacao"]);
    expect(requiresChain(perms, "homologacao")).toEqual([]);
    expect(requiresChain(perms, "nao-existe")).toEqual([]);
  });

  test("unmetRequires aponta cada permissão marcada sem a que ela exige", () => {
    expect(unmetRequires(perms, ["homologacao", "editor", "gestor"])).toEqual([]);
    expect(unmetRequires(perms, ["gestor", "homologacao"])).toEqual([
      { key: "gestor", requires: "editor" },
    ]);
    expect(unmetRequires(perms, ["editor"])).toEqual([{ key: "editor", requires: "homologacao" }]);
  });

  test("profileAccepts: lista ausente ou vazia aceita todas", () => {
    expect(profileAccepts({}, "gestor")).toBe(true);
    expect(profileAccepts({ permissions: [] }, "gestor")).toBe(true);
    expect(profileAccepts({ permissions: ["editor"] }, "editor")).toBe(true);
    expect(profileAccepts({ permissions: ["editor"] }, "gestor")).toBe(false);
  });

  test("unacceptedPermissions lista as que o perfil não aceita", () => {
    expect(unacceptedPermissions({ permissions: ["editor"] }, ["editor", "gestor"])).toEqual([
      "gestor",
    ]);
    expect(unacceptedPermissions({}, ["editor", "gestor"])).toEqual([]);
  });
});
