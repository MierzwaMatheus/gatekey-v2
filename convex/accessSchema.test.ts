import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import { internal } from "./_generated/api";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const system = { type: "system" as const };

async function setup(clientExtra: Record<string, unknown> = {}) {
  const t = convexTest(schema, modules);
  const tenantId = await t.mutation(internal.tenants.create, {
    actor: system,
    slug: "mmlo",
    name: "mmlo",
  });
  for (const key of ["regional", "loja"]) {
    await t.mutation(internal.entities.createType, { actor: system, tenantId, key, name: key });
  }
  const clientId = await t.mutation(internal.clients.create, {
    actor: system,
    tenantId,
    clientId: "vendas",
    name: "Vendas",
    type: "public",
    redirectUris: ["https://vendas.test/cb"],
    ...clientExtra,
  });
  return { t, tenantId, clientId };
}

/** Schema de exemplo: admin exclusivo, gerente por regional, vendedor por loja na regional. */
const valid = {
  profiles: [
    { key: "admin", dimensions: [] },
    { key: "gerente", dimensions: ["regional"] },
    { key: "vendedor", dimensions: ["regional", "loja"] },
  ],
  scopes: [{ key: "pedidos:read" }, { key: "pedidos:write" }],
  modifiers: [{ key: "somente_leitura" }],
  dimensions: [
    { key: "regional", entityType: "regional" },
    { key: "loja", entityType: "loja", dependsOn: "regional" },
  ],
};

describe("accessSchema.set", () => {
  test("grava, consulta e versiona", async () => {
    const { t, clientId } = await setup();
    await t.mutation(internal.accessSchema.set, { actor: system, clientId, ...valid });
    let s = await t.query(internal.accessSchema.get, { clientId });
    expect(s?.version).toBe(1);
    expect(s?.profiles.map((p) => p.key)).toEqual(["admin", "gerente", "vendedor"]);

    await t.mutation(internal.accessSchema.set, {
      actor: system,
      clientId,
      ...valid,
      scopes: [...valid.scopes, { key: "relatorios:read" }],
    });
    s = await t.query(internal.accessSchema.get, { clientId });
    expect(s?.version).toBe(2);
    const all = await t.run((ctx) => ctx.db.query("accessSchemas").collect());
    expect(all).toHaveLength(1);
  });

  test("recusa chave repetida", async () => {
    const { t, clientId } = await setup();
    await expect(
      t.mutation(internal.accessSchema.set, {
        actor: system,
        clientId,
        ...valid,
        scopes: [{ key: "a" }, { key: "a" }],
      }),
    ).rejects.toThrow(/DUPLICATE_KEY/);
  });

  test("recusa perfil com dimensão que não existe", async () => {
    const { t, clientId } = await setup();
    await expect(
      t.mutation(internal.accessSchema.set, {
        actor: system,
        clientId,
        ...valid,
        profiles: [{ key: "x", dimensions: ["filial"] }],
      }),
    ).rejects.toThrow(/UNKNOWN_DIMENSION/);
  });

  test("recusa dimensão com entityType que o tenant não tem", async () => {
    const { t, clientId } = await setup();
    await expect(
      t.mutation(internal.accessSchema.set, {
        actor: system,
        clientId,
        ...valid,
        dimensions: [...valid.dimensions, { key: "filial", entityType: "filial" }],
      }),
    ).rejects.toThrow(/UNKNOWN_ENTITY_TYPE/);
  });

  test("recusa dependsOn para dimensão inexistente ou para si mesma", async () => {
    const { t, clientId } = await setup();
    for (const dependsOn of ["pais", "loja"]) {
      await expect(
        t.mutation(internal.accessSchema.set, {
          actor: system,
          clientId,
          ...valid,
          dimensions: [
            { key: "regional", entityType: "regional" },
            { key: "loja", entityType: "loja", dependsOn },
          ],
        }),
      ).rejects.toThrow(/INVALID_DEPENDS_ON/);
    }
  });

  test("recusa ciclo de dependsOn", async () => {
    const { t, clientId } = await setup();
    await expect(
      t.mutation(internal.accessSchema.set, {
        actor: system,
        clientId,
        ...valid,
        profiles: [{ key: "admin", dimensions: [] }],
        dimensions: [
          { key: "regional", entityType: "regional", dependsOn: "loja" },
          { key: "loja", entityType: "loja", dependsOn: "regional" },
        ],
      }),
    ).rejects.toThrow(/DEPENDENCY_CYCLE/);
  });

  test("perfil que usa dimensão dependente precisa da dimensão de que ela depende", async () => {
    const { t, clientId } = await setup();
    await expect(
      t.mutation(internal.accessSchema.set, {
        actor: system,
        clientId,
        ...valid,
        profiles: [{ key: "vendedor", dimensions: ["loja"] }],
      }),
    ).rejects.toThrow(/DEPENDENCY_NOT_IN_PROFILE/);
  });

  test("defaultProfile do client precisa existir e ser exclusivo (sem dimensão)", async () => {
    const { t, clientId } = await setup({ signupMode: "open", defaultProfile: "gerente" });
    await expect(
      t.mutation(internal.accessSchema.set, { actor: system, clientId, ...valid }),
    ).rejects.toThrow(/INVALID_DEFAULT_PROFILE/);

    const other = await setup({ signupMode: "open", defaultProfile: "leitor" });
    await expect(
      other.t.mutation(internal.accessSchema.set, {
        actor: system,
        clientId: other.clientId,
        ...valid,
      }),
    ).rejects.toThrow(/INVALID_DEFAULT_PROFILE/);
  });

  test("registra no audit log", async () => {
    const { t, clientId } = await setup();
    await t.mutation(internal.accessSchema.set, { actor: system, clientId, ...valid });
    const [entry] = await t.query(internal.audit.listByClient, { clientId });
    expect(entry).toMatchObject({ action: "access_schema.updated", details: { version: 1 } });
  });
});
