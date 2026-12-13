import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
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

async function seedTree() {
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
  return { t, tenantId, sul, loja };
}

describe("entities.get e listPage", () => {
  test("get só devolve entidade do tenant pedido", async () => {
    const { t, tenantId, loja } = await seedTree();
    const other = await t.mutation(internal.tenants.create, {
      actor: system,
      slug: "outro",
      name: "outro",
    });
    expect((await t.query(internal.entities.get, { tenantId, entityId: loja }))?.name).toBe(
      "Loja 1",
    );
    expect(await t.query(internal.entities.get, { tenantId: other, entityId: loja })).toBeNull();
  });

  test("listPage pagina por cursor, com filtro opcional de tipo", async () => {
    const { t, tenantId } = await seedTree();
    const p1 = await t.query(internal.entities.listPage, {
      tenantId,
      paginationOpts: { numItems: 1, cursor: null },
    });
    expect(p1.page).toHaveLength(1);
    expect(p1.isDone).toBe(false);
    const p2 = await t.query(internal.entities.listPage, {
      tenantId,
      paginationOpts: { numItems: 5, cursor: p1.continueCursor },
    });
    expect(p2.page).toHaveLength(1);
    const lojas = await t.query(internal.entities.listPage, {
      tenantId,
      type: "loja",
      paginationOpts: { numItems: 5, cursor: null },
    });
    expect(lojas.page.map((e) => e.name)).toEqual(["Loja 1"]);
  });
});

describe("entities.update", () => {
  test("edita nome, externalId e pai, e grava no audit log", async () => {
    const { t, tenantId, sul, loja } = await seedTree();
    const norte = await t.mutation(internal.entities.create, {
      actor: system,
      tenantId,
      type: "regional",
      name: "Norte",
    });
    await t.mutation(internal.entities.update, {
      actor: system,
      tenantId,
      entityId: loja,
      name: "Loja Um",
      externalId: "L-1",
      parentId: norte,
    });
    const doc = await t.run((ctx) => ctx.db.get("entities", loja));
    expect(doc).toMatchObject({ name: "Loja Um", externalId: "L-1", parentId: norte });
    await t.mutation(internal.entities.update, {
      actor: system,
      tenantId,
      entityId: loja,
      parentId: null,
      externalId: null,
    });
    const cleared = await t.run((ctx) => ctx.db.get("entities", loja));
    expect(cleared?.parentId).toBeUndefined();
    expect(cleared?.externalId).toBeUndefined();
    const audit = await t.run((ctx) => ctx.db.query("auditLog").collect());
    expect(audit.filter((a) => a.action === "entity.updated")).toHaveLength(2);
    expect(sul).toBeTruthy();
  });

  test("recusa ciclo, pai de outro tenant, externalId repetido e entidade de outro tenant", async () => {
    const { t, tenantId, sul, loja } = await seedTree();
    await expect(
      t.mutation(internal.entities.update, {
        actor: system,
        tenantId,
        entityId: sul,
        parentId: loja,
      }),
    ).rejects.toThrow(/INVALID_PARENT/);
    await expect(
      t.mutation(internal.entities.update, {
        actor: system,
        tenantId,
        entityId: sul,
        parentId: sul,
      }),
    ).rejects.toThrow(/INVALID_PARENT/);
    const other = await t.mutation(internal.tenants.create, {
      actor: system,
      slug: "outro",
      name: "outro",
    });
    await expect(
      t.mutation(internal.entities.update, {
        actor: system,
        tenantId: other,
        entityId: loja,
        name: "x",
      }),
    ).rejects.toThrow(/NOT_FOUND/);
    const dup = await t.mutation(internal.entities.create, {
      actor: system,
      tenantId,
      type: "loja",
      name: "Loja 2",
      externalId: "L002",
    });
    await expect(
      t.mutation(internal.entities.update, {
        actor: system,
        tenantId,
        entityId: dup,
        externalId: "L001",
      }),
    ).rejects.toThrow(/EXTERNAL_ID_TAKEN/);
  });
});

describe("entities.remove", () => {
  test("apaga entidade sem filhos nem uso e grava no audit log", async () => {
    const { t, tenantId, loja } = await seedTree();
    await t.mutation(internal.entities.remove, { actor: system, tenantId, entityId: loja });
    expect(await t.run((ctx) => ctx.db.get("entities", loja))).toBeNull();
    const audit = await t.run((ctx) => ctx.db.query("auditLog").collect());
    expect(audit.some((a) => a.action === "entity.deleted")).toBe(true);
  });

  test("recusa apagar entidade com filhos", async () => {
    const { t, tenantId, sul } = await seedTree();
    await expect(
      t.mutation(internal.entities.remove, { actor: system, tenantId, entityId: sul }),
    ).rejects.toThrow(/ENTITY_HAS_CHILDREN/);
  });

  test("recusa apagar entidade usada em grant ou convite pendente", async () => {
    const { t, tenantId, sul, loja } = await seedTree();
    const clientDocId = await t.mutation(internal.clients.create, {
      actor: system,
      tenantId,
      name: "app",
      type: "public",
      redirectUris: ["https://app.mmlo.app/cb"],
    });
    await t.mutation(internal.accessSchema.set, {
      actor: system,
      clientId: clientDocId,
      profiles: [{ key: "gerente", dimensions: ["loja"] }],
      scopes: [],
      modifiers: [],
      dimensions: [{ key: "loja", entityType: "loja" }],
    });
    await t.run(async (ctx) => {
      const userId = await ctx.db.insert("users", { createdAt: Date.now() });
      await ctx.db.insert("grants", {
        tenantId,
        clientId: clientDocId,
        userId,
        profile: "gerente",
        scopes: [],
        modifiers: [],
        dimensions: [{ dimension: "loja", entityId: loja }],
      });
    });
    await expect(
      t.mutation(internal.entities.remove, { actor: system, tenantId, entityId: loja }),
    ).rejects.toThrow(/ENTITY_IN_USE/);
    expect(sul).toBeTruthy();
  });
});

describe("entities.listAll", () => {
  test("lista todas as entidades do tenant de todos os tipos, sem vazar outros tenants", async () => {
    const { t, tenantId } = await setup();
    const other = await t.mutation(internal.tenants.create, {
      actor: system,
      slug: "outro",
      name: "Outro",
    });
    await t.mutation(internal.entities.createType, {
      actor: system,
      tenantId,
      key: "empresa",
      name: "Empresa",
    });
    await t.mutation(internal.entities.createType, {
      actor: system,
      tenantId,
      key: "area",
      name: "Área",
    });
    await t.mutation(internal.entities.createType, {
      actor: system,
      tenantId: other,
      key: "empresa",
      name: "Empresa",
    });

    const emp = await t.mutation(internal.entities.create, {
      actor: system,
      tenantId,
      type: "empresa",
      name: "InBot",
    });
    const area = await t.mutation(internal.entities.create, {
      actor: system,
      tenantId,
      type: "area",
      name: "UX",
      parentId: emp,
    });
    await t.mutation(internal.entities.create, {
      actor: system,
      tenantId: other,
      type: "empresa",
      name: "Alheia",
    });

    const all = await t.query(internal.entities.listAll, { tenantId });
    expect(new Set(all.map((e) => e._id))).toEqual(new Set([emp, area]));
  });
});

describe("nome único entre irmãs", () => {
  async function withTypes() {
    const s = await setup();
    for (const key of ["empresa", "area", "departamento"]) {
      await s.t.mutation(internal.entities.createType, {
        actor: system,
        tenantId: s.tenantId,
        key,
        name: key,
      });
    }
    const make = (type: string, name: string, parentId?: Id<"entities">) =>
      s.t.mutation(internal.entities.create, {
        actor: system,
        tenantId: s.tenantId,
        type,
        name,
        parentId,
      });
    return { ...s, make };
  }

  test("recusa filha com o nome de outra filha do mesmo pai, de qualquer tipo", async () => {
    const { make } = await withTypes();
    const inbot = await make("empresa", "InBot");
    await make("departamento", "Vendas", inbot);
    await expect(make("area", "Vendas", inbot)).rejects.toThrow(/ENTITY_NAME_TAKEN/);
    await expect(make("departamento", " vendas ", inbot)).rejects.toThrow(/ENTITY_NAME_TAKEN/);
    await make("departamento", "Comunicação", inbot);
    await expect(make("area", "comunicacao", inbot)).rejects.toThrow(/ENTITY_NAME_TAKEN/);
  });

  test("aceita o mesmo nome com pais diferentes e recusa repetido na raiz", async () => {
    const { make } = await withTypes();
    const inbot = await make("empresa", "InBot");
    const azul = await make("empresa", "Azul");
    await make("area", "Bots", inbot);
    await make("area", "Bots", azul);
    await expect(make("empresa", "inbot")).rejects.toThrow(/ENTITY_NAME_TAKEN/);
  });

  test("não deixa renomear nem mover para cima de uma irmã com o mesmo nome", async () => {
    const { t, tenantId, make } = await withTypes();
    const inbot = await make("empresa", "InBot");
    const azul = await make("empresa", "Azul");
    const vendas = await make("departamento", "Vendas", inbot);
    const bots = await make("area", "Bots", inbot);
    const vendasAzul = await make("area", "Vendas", azul);
    const update = (
      entityId: Id<"entities">,
      patch: { name?: string; parentId?: Id<"entities"> },
    ) => t.mutation(internal.entities.update, { actor: system, tenantId, entityId, ...patch });
    await expect(update(bots, { name: "VENDAS" })).rejects.toThrow(/ENTITY_NAME_TAKEN/);
    await expect(update(vendasAzul, { parentId: inbot })).rejects.toThrow(/ENTITY_NAME_TAKEN/);
    await update(vendas, { name: "Vendas" });
    await update(vendas, { name: "Vendas Brasil" });
  });
});
