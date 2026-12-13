import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const system = { type: "system" as const };

/**
 * Tenant com empresas InBot e Azul; cada uma com departamento e área.
 * Dimensão "divisao" aceita área ou departamento; "time" só departamento, travado na InBot.
 */
async function setup() {
  const t = convexTest(schema, modules);
  const tenantId = await t.mutation(internal.tenants.create, {
    actor: system,
    slug: "inbot",
    name: "InBot",
  });
  for (const key of ["empresa", "area", "departamento"]) {
    await t.mutation(internal.entities.createType, { actor: system, tenantId, key, name: key });
  }
  const entity = (type: string, name: string, parentId?: Id<"entities">) =>
    t.mutation(internal.entities.create, { actor: system, tenantId, type, name, parentId });
  const inbot = await entity("empresa", "InBot");
  const azul = await entity("empresa", "Azul");
  const devInbot = await entity("departamento", "Desenvolvimento", inbot);
  const botsInbot = await entity("area", "Bots", inbot);
  const vendasAzul = await entity("departamento", "Vendas", azul);
  const clientId = await t.mutation(internal.clients.create, {
    actor: system,
    tenantId,
    name: "App",
    type: "public",
    redirectUris: ["https://app.test/cb"],
  });
  const userId = await t.run((ctx) => ctx.db.insert("users", { createdAt: Date.now() }));
  const setSchema = (dimensions: Record<string, unknown>[], profiles?: unknown[]) =>
    t.mutation(internal.accessSchema.set, {
      actor: system,
      clientId,
      scopes: [],
      modifiers: [],
      profiles: (profiles ?? [
        { key: "membro", dimensions: dimensions.map((d) => d.key), multiple: [] },
      ]) as never,
      dimensions: dimensions as never,
    });
  const grant = (profile: string, dims: [string, Id<"entities">][]) =>
    t.mutation(internal.grants.grant, {
      actor: system,
      clientId,
      userId,
      profile,
      dimensions: dims.map(([dimension, entityId]) => ({ dimension, entityId })),
    });
  return {
    t,
    tenantId,
    clientId,
    userId,
    inbot,
    azul,
    devInbot,
    botsInbot,
    vendasAzul,
    setSchema,
    grant,
  };
}

describe("dimensão com mais de um tipo (área ou departamento)", () => {
  test("aceita entidade de qualquer tipo da lista e recusa os de fora", async () => {
    const { setSchema, grant, inbot, devInbot, botsInbot } = await setup();
    await setSchema(
      [
        { key: "empresa", entityType: "empresa" },
        {
          key: "divisao",
          entityType: "area",
          entityTypes: ["area", "departamento"],
          dependsOn: "empresa",
        },
      ],
      [
        { key: "a", dimensions: ["empresa", "divisao"] },
        { key: "b", dimensions: ["empresa", "divisao"] },
        { key: "c", dimensions: ["empresa", "divisao"] },
      ],
    );
    await grant("a", [
      ["empresa", inbot],
      ["divisao", devInbot],
    ]);
    await grant("b", [
      ["empresa", inbot],
      ["divisao", botsInbot],
    ]);
    await expect(
      grant("c", [
        ["empresa", inbot],
        ["divisao", inbot],
      ]),
    ).rejects.toThrow(/INVALID_DIMENSION_VALUE/);
  });

  test("schema recusa tipo inexistente, lista sem o tipo principal e tipo repetido", async () => {
    const { setSchema } = await setup();
    await expect(
      setSchema([{ key: "d", entityType: "area", entityTypes: ["area", "fantasma"] }]),
    ).rejects.toThrow(/UNKNOWN_ENTITY_TYPE/);
    await expect(
      setSchema([{ key: "d", entityType: "area", entityTypes: ["departamento"] }]),
    ).rejects.toThrow(/INVALID_ENTITY_TYPES/);
    await expect(
      setSchema([{ key: "d", entityType: "area", entityTypes: ["area", "area"] }]),
    ).rejects.toThrow(/INVALID_ENTITY_TYPES/);
  });

  test("schema não tira um tipo que um acesso já usa", async () => {
    const { setSchema, grant, devInbot } = await setup();
    const both = { key: "d", entityType: "area", entityTypes: ["area", "departamento"] };
    await setSchema([both]);
    await grant("membro", [["d", devInbot]]);
    await expect(setSchema([{ key: "d", entityType: "area" }])).rejects.toThrow(/SCHEMA_IN_USE/);
  });
});

describe("trava da dimensão em entidades (within)", () => {
  test("só aceita o que está dentro de uma das entidades da trava", async () => {
    const { setSchema, grant, inbot, azul, devInbot, vendasAzul } = await setup();
    await setSchema([{ key: "time", entityType: "departamento", within: [inbot] }]);
    await grant("membro", [["time", devInbot]]);
    await expect(grant("membro", [["time", vendasAzul]])).rejects.toThrow(/OUTSIDE_WITHIN/);

    await setSchema([{ key: "time", entityType: "departamento", within: [inbot, azul] }]);
    await grant("membro", [["time", vendasAzul]]);
  });

  test("schema recusa trava vazia, repetida ou com entidade de outro tenant", async () => {
    const { t, setSchema, inbot } = await setup();
    const otherTenant = await t.mutation(internal.tenants.create, {
      actor: system,
      slug: "outro",
      name: "outro",
    });
    await t.mutation(internal.entities.createType, {
      actor: system,
      tenantId: otherTenant,
      key: "empresa",
      name: "empresa",
    });
    const foreign = await t.mutation(internal.entities.create, {
      actor: system,
      tenantId: otherTenant,
      type: "empresa",
      name: "X",
    });
    for (const within of [[], [inbot, inbot], [foreign]]) {
      await expect(
        setSchema([{ key: "time", entityType: "departamento", within }]),
      ).rejects.toThrow(/INVALID_WITHIN/);
    }
  });

  test("schema não trava fora um acesso que já existe", async () => {
    const { setSchema, grant, inbot, vendasAzul } = await setup();
    await setSchema([{ key: "time", entityType: "departamento" }]);
    await grant("membro", [["time", vendasAzul]]);
    await expect(
      setSchema([{ key: "time", entityType: "departamento", within: [inbot] }]),
    ).rejects.toThrow(/SCHEMA_IN_USE/);
  });

  test("entidade usada numa trava não pode ser apagada", async () => {
    const { t, tenantId, setSchema, azul, vendasAzul } = await setup();
    await setSchema([{ key: "time", entityType: "departamento", within: [azul] }]);
    await t.mutation(internal.entities.remove, { actor: system, tenantId, entityId: vendasAzul });
    await expect(
      t.mutation(internal.entities.remove, { actor: system, tenantId, entityId: azul }),
    ).rejects.toThrow(/ENTITY_IN_USE/);
  });
});
