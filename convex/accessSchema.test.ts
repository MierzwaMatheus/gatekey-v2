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
  permissions: [
    { key: "pedidos:read" },
    { key: "pedidos:write", requires: "pedidos:read" },
    { key: "somente_leitura" },
  ],
  dimensions: [
    { key: "regional", entityType: "regional" },
    { key: "loja", entityType: "loja", dependsOn: "regional" },
  ],
};

describe("accessSchema.set", () => {
  test("perfil guarda o texto próprio do convite e recusa texto vazio, longo ou com quebra", async () => {
    const { t, clientId } = await setup();
    const save = (invite: { sender: string; purpose: string }) =>
      t.mutation(internal.accessSchema.set, {
        actor: system,
        clientId,
        profiles: [{ key: "cliente", dimensions: [], invite }],
        permissions: [],
        dimensions: [],
      });
    const ok = { sender: "Oficina Exemplo", purpose: "acompanhar seu carro" };
    await save(ok);
    const s = await t.query(internal.accessSchema.get, { clientId });
    expect(s?.profiles[0]?.invite).toEqual(ok);
    for (const bad of [
      { ...ok, sender: " " },
      { ...ok, purpose: "" },
      { ...ok, sender: "a".repeat(61) },
      { ...ok, purpose: "a".repeat(81) },
      { ...ok, sender: "Oficina\nBcc: x@y.z" },
    ]) {
      await expect(save(bad)).rejects.toThrow(/INVALID_INVITE_TEXT/);
    }
  });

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
      permissions: [...valid.permissions, { key: "relatorios:read" }],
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
        permissions: [{ key: "a" }, { key: "a" }],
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

describe("accessSchema.set: permissões", () => {
  test("grava permissões e as do perfil (aceitas e marcadas), sem campos antigos", async () => {
    const { t, clientId } = await setup();
    await t.mutation(internal.accessSchema.set, {
      actor: system,
      clientId,
      ...valid,
      profiles: [
        {
          key: "admin",
          dimensions: [],
          permissions: ["pedidos:read", "pedidos:write"],
          defaultPermissions: ["pedidos:read"],
        },
      ],
    });
    const s = await t.query(internal.accessSchema.get, { clientId });
    expect(s?.permissions?.map((p) => p.key)).toEqual([
      "pedidos:read",
      "pedidos:write",
      "somente_leitura",
    ]);
    expect(s?.permissions?.[1]).toMatchObject({ requires: "pedidos:read" });
    expect(s?.profiles[0]).toMatchObject({
      permissions: ["pedidos:read", "pedidos:write"],
      defaultPermissions: ["pedidos:read"],
    });
    expect(s).not.toHaveProperty("scopes");
    expect(s).not.toHaveProperty("modifiers");
  });

  test("recusa ciclo em requires", async () => {
    const { t, clientId } = await setup();
    await expect(
      t.mutation(internal.accessSchema.set, {
        actor: system,
        clientId,
        ...valid,
        permissions: [
          { key: "a", requires: "b" },
          { key: "b", requires: "a" },
        ],
      }),
    ).rejects.toThrow(/REQUIRES_CYCLE/);
  });

  test("a tabela ainda aceita o formato antigo (para a migração)", async () => {
    const { t, tenantId, clientId } = await setup();
    await t.run((ctx) =>
      ctx.db.insert("accessSchemas", {
        tenantId,
        clientId,
        profiles: [{ key: "admin", dimensions: [], modifiers: ["m"], defaultScopes: ["s"] }],
        scopes: [{ key: "s" }],
        modifiers: [{ key: "m", requires: undefined }],
        dimensions: [],
        version: 1,
      }),
    );
    const s = await t.query(internal.accessSchema.get, { clientId });
    expect(s?.scopes).toEqual([{ key: "s" }]);
    expect(s?.permissions).toBeUndefined();
  });

  /** Grant ainda no formato de scopes + modifiers (a onda dos grants troca por permissions). */
  async function withGrant(scopes: string[], modifiers: string[]) {
    const ctx = await setup();
    await ctx.t.mutation(internal.accessSchema.set, {
      actor: system,
      clientId: ctx.clientId,
      ...valid,
    });
    await ctx.t.run(async (db) => {
      const userId = await db.db.insert("users", { createdAt: Date.now() });
      await db.db.insert("grants", {
        tenantId: ctx.tenantId,
        clientId: ctx.clientId,
        userId,
        profile: "admin",
        scopes,
        modifiers,
        dimensions: [],
      });
    });
    return ctx;
  }

  test("não remove permissão que um grant usa", async () => {
    const { t, clientId } = await withGrant(["pedidos:read"], ["somente_leitura"]);
    await expect(
      t.mutation(internal.accessSchema.set, {
        actor: system,
        clientId,
        ...valid,
        permissions: [{ key: "pedidos:read" }],
      }),
    ).rejects.toThrow(/SCHEMA_IN_USE/);
  });

  test("não deixa o perfil do grant parar de aceitar a permissão", async () => {
    const { t, clientId } = await withGrant(["pedidos:read"], []);
    await expect(
      t.mutation(internal.accessSchema.set, {
        actor: system,
        clientId,
        ...valid,
        profiles: [{ key: "admin", dimensions: [], permissions: ["somente_leitura"] }],
      }),
    ).rejects.toThrow(/SCHEMA_IN_USE/);
  });

  test("não cria requires que um grant existente deixa de cumprir", async () => {
    const { t, clientId } = await withGrant([], ["somente_leitura"]);
    await expect(
      t.mutation(internal.accessSchema.set, {
        actor: system,
        clientId,
        ...valid,
        permissions: [
          { key: "pedidos:read" },
          { key: "somente_leitura", requires: "pedidos:read" },
        ],
      }),
    ).rejects.toThrow(/SCHEMA_IN_USE/);
  });

  test("grant com permissões ainda válidas não impede a alteração", async () => {
    const { t, clientId } = await withGrant(["pedidos:read", "pedidos:write"], ["somente_leitura"]);
    await expect(
      t.mutation(internal.accessSchema.set, {
        actor: system,
        clientId,
        ...valid,
        permissions: [...valid.permissions, { key: "relatorios:read" }],
      }),
    ).resolves.toBe(2);
  });
});
