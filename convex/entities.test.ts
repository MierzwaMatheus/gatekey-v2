import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import { internal } from "./_generated/api";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const system = { type: "system" as const };

async function setup() {
  const t = convexTest(schema, modules);
  const tenantId = await t.mutation(internal.tenants.create, {
    actor: system,
    slug: "mmlo",
    name: "mmlo",
  });
  return { t, tenantId };
}

describe("entities.createType", () => {
  test("cria tipo e recusa key repetida no mesmo tenant", async () => {
    const { t, tenantId } = await setup();
    await t.mutation(internal.entities.createType, {
      actor: system,
      tenantId,
      key: "regional",
      name: "Regional",
    });
    await expect(
      t.mutation(internal.entities.createType, {
        actor: system,
        tenantId,
        key: "regional",
        name: "x",
      }),
    ).rejects.toThrow(/ENTITY_TYPE_TAKEN/);
    const types = await t.query(internal.entities.listTypes, { tenantId });
    expect(types.map((x) => x.key)).toEqual(["regional"]);
  });

  test("recusa key fora do formato", async () => {
    const { t, tenantId } = await setup();
    await expect(
      t.mutation(internal.entities.createType, {
        actor: system,
        tenantId,
        key: "Loja X",
        name: "x",
      }),
    ).rejects.toThrow(/INVALID_KEY/);
  });
});

describe("entities.create", () => {
  test("cria entidade com pai e consulta por tipo", async () => {
    const { t, tenantId } = await setup();
    for (const key of ["regional", "loja"]) {
      await t.mutation(internal.entities.createType, { actor: system, tenantId, key, name: key });
    }
    const sul = await t.mutation(internal.entities.create, {
      actor: system,
      tenantId,
      type: "regional",
      name: "Sul",
    });
    const loja = await t.mutation(internal.entities.create, {
      actor: system,
      tenantId,
      type: "loja",
      name: "Loja 1",
      parentId: sul,
      externalId: "L001",
    });
    const lojas = await t.query(internal.entities.listByType, { tenantId, type: "loja" });
    expect(lojas).toHaveLength(1);
    expect(lojas[0]).toMatchObject({ _id: loja, parentId: sul, externalId: "L001" });
  });

  test("recusa tipo que não existe no tenant", async () => {
    const { t, tenantId } = await setup();
    await expect(
      t.mutation(internal.entities.create, { actor: system, tenantId, type: "loja", name: "x" }),
    ).rejects.toThrow(/UNKNOWN_ENTITY_TYPE/);
  });

  test("recusa pai de outro tenant", async () => {
    const { t, tenantId } = await setup();
    const other = await t.mutation(internal.tenants.create, {
      actor: system,
      slug: "b",
      name: "b",
    });
    for (const tid of [tenantId, other]) {
      await t.mutation(internal.entities.createType, {
        actor: system,
        tenantId: tid,
        key: "loja",
        name: "Loja",
      });
    }
    const alheia = await t.mutation(internal.entities.create, {
      actor: system,
      tenantId: other,
      type: "loja",
      name: "x",
    });
    await expect(
      t.mutation(internal.entities.create, {
        actor: system,
        tenantId,
        type: "loja",
        name: "y",
        parentId: alheia,
      }),
    ).rejects.toThrow(/INVALID_PARENT/);
  });

  test("externalId é único por tenant e tipo", async () => {
    const { t, tenantId } = await setup();
    await t.mutation(internal.entities.createType, {
      actor: system,
      tenantId,
      key: "loja",
      name: "L",
    });
    const args = { actor: system, tenantId, type: "loja", name: "x", externalId: "L1" };
    await t.mutation(internal.entities.create, args);
    await expect(t.mutation(internal.entities.create, args)).rejects.toThrow(/EXTERNAL_ID_TAKEN/);
  });

  test("registra no audit log", async () => {
    const { t, tenantId } = await setup();
    await t.mutation(internal.entities.createType, {
      actor: system,
      tenantId,
      key: "loja",
      name: "L",
    });
    const id = await t.mutation(internal.entities.create, {
      actor: system,
      tenantId,
      type: "loja",
      name: "x",
    });
    const entries = await t.query(internal.audit.listByTenant, { tenantId });
    expect(entries[0]).toMatchObject({ action: "entity.created", target: { type: "entity", id } });
  });
});
