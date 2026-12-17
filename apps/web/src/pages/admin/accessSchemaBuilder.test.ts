import { describe, expect, it } from "vitest";
import {
  GUIDE_EXAMPLE_SCHEMA,
  SCHEMA_PRESETS,
  buildPreviewTokenClaims,
  dimensionCandidates,
  fromSchemaDoc,
  slugifyKey,
  toSchemaPayload,
  togglePermission,
  validateSchemaDraft,
  type SchemaDraft,
} from "./accessSchemaBuilder";

const EMPTY_PROFILE = {
  key: "",
  name: "",
  description: "",
  dimensions: [],
  multiple: [],
  defaultPermissions: [],
};

describe("accessSchemaBuilder", () => {
  it("slugifyKey gera chaves válidas em português e trata números/acentos", () => {
    expect(slugifyKey("Gerente Regional")).toBe("gerente_regional");
    expect(slugifyKey("Atenção & Aprovação")).toBe("atencao_aprovacao");
    expect(slugifyKey("123 Loja")).toBe("item_123_loja");
    expect(slugifyKey("   ")).toBe("");
  });

  it("SCHEMA_PRESETS fornece 3 modelos prontos válidos", () => {
    const simple = SCHEMA_PRESETS.simple.build([]);
    const levels = SCHEMA_PRESETS.levels.build([]);
    const matrix = SCHEMA_PRESETS.matrix.build([{ key: "loja", name: "Loja" }]);

    expect(validateSchemaDraft(simple).valid).toBe(true);
    expect(validateSchemaDraft(levels).valid).toBe(true);
    expect(validateSchemaDraft(matrix).valid).toBe(true);
    expect(matrix.dimensions[0]?.entityType).toBe("loja");
    expect(levels.permissions.map((p) => p.key)).toEqual(["read", "write", "export"]);
    expect(validateSchemaDraft(GUIDE_EXAMPLE_SCHEMA).valid).toBe(true);
  });

  it("validateSchemaDraft detecta ciclos, dependência ausente no perfil, multiple inválido e regras de permissions", () => {
    const bad: SchemaDraft = {
      dimensions: [
        { key: "regional", name: "Regional", entityType: "regional", dependsOn: "loja" },
        { key: "loja", name: "Loja", entityType: "loja", dependsOn: "regional" },
      ],
      profiles: [
        {
          key: "gerente",
          name: "Gerente",
          description: "",
          dimensions: ["loja"],
          multiple: ["regional"],
          permissions: ["approve"],
          defaultPermissions: ["inexistente", "read", "approve"],
        },
      ],
      permissions: [
        { key: "read", description: "Ler", requires: "" },
        { key: "export", description: "Exportar", requires: "export" },
        { key: "approve", description: "Aprovar", requires: "export" },
      ],
    };

    const res = validateSchemaDraft(bad);
    expect(res.valid).toBe(false);
    expect(res.dimensions[0]?.some((m) => /ciclo/i.test(m))).toBe(true);
    expect(res.profiles[0]?.some((m) => /depende de "regional"/i.test(m))).toBe(true);
    expect(res.profiles[0]?.some((m) => /não está no perfil/i.test(m))).toBe(true);
    expect(res.profiles[0]?.some((m) => /inexistente/i.test(m))).toBe(true);
    expect(res.profiles[0]?.some((m) => /não aceita "export"/i.test(m))).toBe(true);
    expect(res.profiles[0]?.some((m) => /vem marcada.*não.*aceita/i.test(m))).toBe(true);
    expect(res.profiles[0]?.some((m) => /vem marcada sem "export"/i.test(m))).toBe(true);
    expect(res.permissions[1]?.some((m) => /si mesm/i.test(m))).toBe(true);
  });

  it("togglePermission puxa cadeia de requires ao marcar e solta dependentes ao desmarcar", () => {
    const perms = [
      { key: "homologacao" },
      { key: "editor", requires: "homologacao" },
      { key: "gestor", requires: "editor" },
    ];
    expect(togglePermission(perms, [], "gestor")).toEqual(["homologacao", "editor", "gestor"]);
    expect(togglePermission(perms, ["homologacao", "editor", "gestor"], "editor")).toEqual([
      "homologacao",
    ]);
  });

  it("texto próprio do convite: ida e volta, e some quando os dois campos ficam vazios", () => {
    const base = { ...EMPTY_PROFILE, key: "cliente" };
    const doc = (invite?: { sender: string; purpose: string }) =>
      toSchemaPayload({ dimensions: [], permissions: [], profiles: [{ ...base, invite }] });
    const text = { sender: "Oficina Exemplo", purpose: "acompanhar seu carro" };
    const payload = doc({ sender: " Oficina Exemplo ", purpose: "acompanhar seu carro" });
    expect(payload.profiles[0]?.invite).toEqual(text);
    const back = fromSchemaDoc({
      ...payload,
      _id: "s1" as never,
      _creationTime: 1,
      tenantId: "t1" as never,
      clientId: "c1" as never,
      version: 1,
    });
    expect(back.profiles[0]?.invite).toEqual(text);
    expect(doc({ sender: " ", purpose: "" }).profiles[0]).not.toHaveProperty("invite");
    expect(doc().profiles[0]).not.toHaveProperty("invite");
  });

  it("toSchemaPayload e fromSchemaDoc preservam todas as regras avançadas", () => {
    const payload = toSchemaPayload(GUIDE_EXAMPLE_SCHEMA);
    expect(payload.profiles.find((p) => p.key === "admin")?.managesUsers).toBe(true);
    expect(payload.profiles.find((p) => p.key === "gerente")?.multiple).toEqual(["loja"]);
    expect(payload.permissions.find((p) => p.key === "approve")?.requires).toBe("export");

    const roundtrip = fromSchemaDoc({
      ...payload,
      _id: "s1" as never,
      _creationTime: 1,
      tenantId: "t1" as never,
      clientId: "c1" as never,
      version: 3,
    });
    expect(roundtrip.profiles.find((p) => p.key === "gerente")?.multiple).toEqual(["loja"]);
    expect(roundtrip.permissions.find((p) => p.key === "approve")?.requires).toBe("export");
    expect(roundtrip.profiles.find((p) => p.key === "admin")?.defaultPermissions).toEqual([
      "read",
      "write",
    ]);
  });

  it("buildPreviewTokenClaims gera claims reais com permissions e aplica mappers do client", () => {
    const claims = buildPreviewTokenClaims({
      draft: GUIDE_EXAMPLE_SCHEMA,
      clientId: "portal-vendas",
      mappers: [
        {
          kind: "flattenGrants",
          claim: "permissoes",
          template: "{profile}:{dimension.loja.externalId}",
          targets: ["access_token"],
        },
        {
          kind: "fixedClaim",
          claim: "sistema",
          value: "gatekey",
          targets: ["access_token"],
        },
      ],
      grant: {
        profile: "gerente",
        permissions: ["read", "export"],
        dimensions: [
          { dimension: "regional", entityId: "ent_reg_1" },
          { dimension: "loja", entityId: "ent_loja_1" },
        ],
      },
      entitiesByType: {
        regional: [{ _id: "ent_reg_1", name: "Sul", externalId: "reg-sul", type: "regional" }],
        loja: [{ _id: "ent_loja_1", name: "Loja Centro", externalId: "loja-01", type: "loja" }],
      },
    });

    expect(claims.gv).toBe(1);
    expect(claims.roles).toEqual(["gerente"]);
    expect(claims.access).toEqual({ profiles: ["gerente"], permissions: ["export", "read"] });
    expect(claims.permissoes).toEqual(["gerente:loja-01"]);
    expect(claims.sistema).toBe("gatekey");
    expect(
      (
        claims.grants as Array<{
          permissions: string[];
          dimensions: Record<string, { id: string }>;
        }>
      )[0],
    ).toMatchObject({
      permissions: ["export", "read"],
      dimensions: { loja: { id: "loja-01" } },
    });
  });

  it("toSchemaPayload e fromSchemaDoc levam os tipos extras e a trava da dimensão", () => {
    const draft: SchemaDraft = {
      ...GUIDE_EXAMPLE_SCHEMA,
      dimensions: [
        {
          key: "divisao",
          name: "Divisão",
          entityType: "area",
          extraTypes: ["departamento"],
          dependsOn: "",
          within: ["e1", "e2"],
        },
      ],
      profiles: [],
    };
    const payload = toSchemaPayload(draft);
    expect(payload.dimensions[0]).toEqual({
      key: "divisao",
      name: "Divisão",
      entityType: "area",
      entityTypes: ["area", "departamento"],
      within: ["e1", "e2"],
    });
    const back = fromSchemaDoc({ ...payload, version: 1 } as never);
    expect(back.dimensions[0]).toMatchObject({
      extraTypes: ["departamento"],
      within: ["e1", "e2"],
    });

    const plain = toSchemaPayload({
      ...draft,
      dimensions: [
        { key: "d", name: "", entityType: "area", dependsOn: "", extraTypes: [], within: [] },
      ],
    });
    expect(plain.dimensions[0]).toEqual({ key: "d", entityType: "area" });
  });

  it("dimensionCandidates filtra por tipos aceitos e pela trava, em qualquer profundidade", () => {
    const e = (id: string, type: string, name: string, parentId?: string) => ({
      _id: id,
      type,
      name,
      ...(parentId ? { parentId } : {}),
    });
    const entities = [
      e("inbot", "empresa", "InBot"),
      e("azul", "empresa", "Azul"),
      e("dev", "departamento", "Desenvolvimento", "inbot"),
      e("bots", "area", "Bots", "inbot"),
      e("sub", "departamento", "Front", "dev"),
      e("vendas", "departamento", "Vendas", "azul"),
    ];
    const ids = (xs: { _id: string }[]) => xs.map((x) => x._id).sort();
    expect(ids(dimensionCandidates({ entityType: "departamento" }, entities))).toEqual([
      "dev",
      "sub",
      "vendas",
    ]);
    expect(
      ids(
        dimensionCandidates(
          { entityType: "area", entityTypes: ["area", "departamento"], within: ["inbot"] },
          entities,
        ),
      ),
    ).toEqual(["bots", "dev", "sub"]);
  });
});
