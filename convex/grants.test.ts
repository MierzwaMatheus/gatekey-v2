import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const system = { type: "system" as const };

const accessSchema = {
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

async function setup() {
  const t = convexTest(schema, modules);
  const tenantId = await t.mutation(internal.tenants.create, {
    actor: system,
    slug: "mmlo",
    name: "mmlo",
  });
  for (const key of ["regional", "loja"]) {
    await t.mutation(internal.entities.createType, { actor: system, tenantId, key, name: key });
  }
  const entity = (type: string, name: string, parentId?: Id<"entities">) =>
    t.mutation(internal.entities.create, { actor: system, tenantId, type, name, parentId });
  const sul = await entity("regional", "Sul");
  const norte = await entity("regional", "Norte");
  const lojaSul = await entity("loja", "Loja Sul", sul);
  const lojaNorte = await entity("loja", "Loja Norte", norte);

  const clientId = await t.mutation(internal.clients.create, {
    actor: system,
    tenantId,
    name: "Vendas",
    type: "public",
    redirectUris: ["https://vendas.test/cb"],
  });
  await t.mutation(internal.accessSchema.set, { actor: system, clientId, ...accessSchema });
  const userId = await t.run((ctx) => ctx.db.insert("users", { createdAt: Date.now() }));
  return { t, tenantId, clientId, userId, sul, norte, lojaSul, lojaNorte };
}

describe("grants.grant", () => {
  test("concede perfil exclusivo com permissões normalizadas e sem campos legados", async () => {
    const { t, clientId, userId } = await setup();
    const id = await t.mutation(internal.grants.grant, {
      actor: system,
      clientId,
      userId,
      profile: "admin",
      permissions: ["pedidos:write", "pedidos:read", "pedidos:read", "somente_leitura"],
    });
    const list = await t.query(internal.grants.listForUserClient, { userId, clientId });
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      _id: id,
      profile: "admin",
      permissions: ["pedidos:read", "pedidos:write", "somente_leitura"],
      dimensions: [],
    });
    expect(list[0]?.scopes).toBeUndefined();
    expect(list[0]?.modifiers).toBeUndefined();
  });

  test("sem permissions informadas, usa defaultPermissions do perfil", async () => {
    const { t, clientId, userId } = await setup();
    await t.mutation(internal.accessSchema.set, {
      actor: system,
      clientId,
      ...accessSchema,
      profiles: [
        { key: "admin", dimensions: [], defaultPermissions: ["pedidos:read"] },
        { key: "gerente", dimensions: ["regional"] },
        { key: "vendedor", dimensions: ["regional", "loja"] },
      ],
    });
    await t.mutation(internal.grants.grant, {
      actor: system,
      clientId,
      userId,
      profile: "admin",
    });
    const list = await t.query(internal.grants.listForUserClient, { userId, clientId });
    expect(list[0]?.permissions).toEqual(["pedidos:read"]);
  });

  test("vários grants dimensionados por usuário", async () => {
    const { t, clientId, userId, sul, norte, lojaNorte } = await setup();
    await t.mutation(internal.grants.grant, {
      actor: system,
      clientId,
      userId,
      profile: "gerente",
      dimensions: [{ dimension: "regional", entityId: sul }],
    });
    await t.mutation(internal.grants.grant, {
      actor: system,
      clientId,
      userId,
      profile: "vendedor",
      dimensions: [
        { dimension: "regional", entityId: norte },
        { dimension: "loja", entityId: lojaNorte },
      ],
    });
    const list = await t.query(internal.grants.listForUserClient, { userId, clientId });
    expect(list.map((g) => g.profile).sort()).toEqual(["gerente", "vendedor"]);
  });

  test("perfil exclusivo não convive com outro grant, nos dois sentidos", async () => {
    const { t, clientId, userId, sul } = await setup();
    await t.mutation(internal.grants.grant, {
      actor: system,
      clientId,
      userId,
      profile: "gerente",
      dimensions: [{ dimension: "regional", entityId: sul }],
    });
    await expect(
      t.mutation(internal.grants.grant, { actor: system, clientId, userId, profile: "admin" }),
    ).rejects.toThrow(/EXCLUSIVE_CONFLICT/);

    const other = await t.run((ctx) => ctx.db.insert("users", { createdAt: Date.now() }));
    await t.mutation(internal.grants.grant, {
      actor: system,
      clientId,
      userId: other,
      profile: "admin",
    });
    await expect(
      t.mutation(internal.grants.grant, {
        actor: system,
        clientId,
        userId: other,
        profile: "gerente",
        dimensions: [{ dimension: "regional", entityId: sul }],
      }),
    ).rejects.toThrow(/EXCLUSIVE_CONFLICT/);
  });

  test("recusa grant repetido (mesmo perfil e mesmas entidades)", async () => {
    const { t, clientId, userId, sul } = await setup();
    const args = {
      actor: system,
      clientId,
      userId,
      profile: "gerente",
      dimensions: [{ dimension: "regional", entityId: sul }],
    };
    await t.mutation(internal.grants.grant, args);
    await expect(t.mutation(internal.grants.grant, args)).rejects.toThrow(/DUPLICATE_GRANT/);
  });

  test("recusa perfil ou permissão fora do accessSchema e requires não satisfeito", async () => {
    const { t, clientId, userId } = await setup();
    const base = { actor: system, clientId, userId, profile: "admin" };
    await expect(t.mutation(internal.grants.grant, { ...base, profile: "dono" })).rejects.toThrow(
      /UNKNOWN_PROFILE/,
    );
    await expect(
      t.mutation(internal.grants.grant, { ...base, permissions: ["estoque:read"] }),
    ).rejects.toThrow(/UNKNOWN_PERMISSION/);
    await expect(
      t.mutation(internal.grants.grant, { ...base, permissions: ["pedidos:write"] }),
    ).rejects.toThrow(/PERMISSION_REQUIRES/);
  });

  test("exige exatamente as dimensões do perfil", async () => {
    const { t, clientId, userId, sul } = await setup();
    await expect(
      t.mutation(internal.grants.grant, { actor: system, clientId, userId, profile: "gerente" }),
    ).rejects.toThrow(/MISSING_DIMENSION/);
    await expect(
      t.mutation(internal.grants.grant, {
        actor: system,
        clientId,
        userId,
        profile: "admin",
        dimensions: [{ dimension: "regional", entityId: sul }],
      }),
    ).rejects.toThrow(/UNEXPECTED_DIMENSION/);
  });

  test("recusa entidade de outro tipo na dimensão", async () => {
    const { t, clientId, userId, lojaSul } = await setup();
    await expect(
      t.mutation(internal.grants.grant, {
        actor: system,
        clientId,
        userId,
        profile: "gerente",
        dimensions: [{ dimension: "regional", entityId: lojaSul }],
      }),
    ).rejects.toThrow(/INVALID_DIMENSION_VALUE/);
  });

  test("recusa entidade de outro tenant", async () => {
    const { t, clientId, userId } = await setup();
    const other = await t.mutation(internal.tenants.create, {
      actor: system,
      slug: "b",
      name: "b",
    });
    await t.mutation(internal.entities.createType, {
      actor: system,
      tenantId: other,
      key: "regional",
      name: "R",
    });
    const alheia = await t.mutation(internal.entities.create, {
      actor: system,
      tenantId: other,
      type: "regional",
      name: "X",
    });
    await expect(
      t.mutation(internal.grants.grant, {
        actor: system,
        clientId,
        userId,
        profile: "gerente",
        dimensions: [{ dimension: "regional", entityId: alheia }],
      }),
    ).rejects.toThrow(/INVALID_DIMENSION_VALUE/);
  });

  test("dependsOn: a loja precisa estar dentro da regional escolhida", async () => {
    const { t, clientId, userId, sul, lojaNorte } = await setup();
    await expect(
      t.mutation(internal.grants.grant, {
        actor: system,
        clientId,
        userId,
        profile: "vendedor",
        dimensions: [
          { dimension: "regional", entityId: sul },
          { dimension: "loja", entityId: lojaNorte },
        ],
      }),
    ).rejects.toThrow(/DEPENDENCY_MISMATCH/);
  });

  test("client sem accessSchema não concede", async () => {
    const { t, tenantId, userId } = await setup();
    const bare = await t.mutation(internal.clients.create, {
      actor: system,
      tenantId,
      name: "Cru",
      type: "public",
      redirectUris: ["https://cru.test/cb"],
    });
    await expect(
      t.mutation(internal.grants.grant, {
        actor: system,
        clientId: bare,
        userId,
        profile: "admin",
      }),
    ).rejects.toThrow(/NO_ACCESS_SCHEMA/);
  });
});

describe("gv (versão dos grants)", () => {
  test("começa em 0 e sobe a cada concessão e revogação, por usuário×client", async () => {
    const { t, clientId, userId, sul } = await setup();
    expect(await t.query(internal.grants.getVersion, { userId, clientId })).toBe(0);
    const g1 = await t.mutation(internal.grants.grant, {
      actor: system,
      clientId,
      userId,
      profile: "gerente",
      dimensions: [{ dimension: "regional", entityId: sul }],
    });
    expect(await t.query(internal.grants.getVersion, { userId, clientId })).toBe(1);
    await t.mutation(internal.grants.revoke, { actor: system, grantId: g1 });
    expect(await t.query(internal.grants.getVersion, { userId, clientId })).toBe(2);

    const other = await t.run((ctx) => ctx.db.insert("users", { createdAt: Date.now() }));
    expect(await t.query(internal.grants.getVersion, { userId: other, clientId })).toBe(0);
  });

  test("bumpVersion sobe sem mexer em grant (ex.: bloqueio do usuário)", async () => {
    const { t, clientId, userId } = await setup();
    expect(await t.mutation(internal.grants.bumpVersion, { userId, clientId })).toBe(1);
    expect(await t.mutation(internal.grants.bumpVersion, { userId, clientId })).toBe(2);
    const rows = await t.run((ctx) => ctx.db.query("grantVersions").collect());
    expect(rows).toHaveLength(1);
  });
});

describe("grants.revoke", () => {
  test("remove o grant e registra no audit log com o que foi revogado", async () => {
    const { t, clientId, userId } = await setup();
    const id = await t.mutation(internal.grants.grant, {
      actor: system,
      clientId,
      userId,
      profile: "admin",
    });
    await t.mutation(internal.grants.revoke, { actor: { type: "user", userId }, grantId: id });
    expect(await t.query(internal.grants.listForUserClient, { userId, clientId })).toEqual([]);
    const [revoked, created] = await t.query(internal.audit.listByClient, { clientId });
    expect(revoked).toMatchObject({
      action: "grant.revoked",
      actor: { type: "user", userId },
      target: { type: "grant", id },
      details: { userId, profile: "admin", gv: 2 },
    });
    expect(created).toMatchObject({ action: "grant.created", details: { gv: 1 } });
  });

  test("grant inexistente dá NOT_FOUND", async () => {
    const { t, clientId, userId } = await setup();
    const id = await t.mutation(internal.grants.grant, {
      actor: system,
      clientId,
      userId,
      profile: "admin",
    });
    await t.mutation(internal.grants.revoke, { actor: system, grantId: id });
    await expect(
      t.mutation(internal.grants.revoke, { actor: system, grantId: id }),
    ).rejects.toThrow(/NOT_FOUND/);
  });
});

describe("accessSchema x grants existentes", () => {
  test("não deixa o schema remover perfil ou permissão em uso", async () => {
    const { t, clientId, userId } = await setup();
    await t.mutation(internal.grants.grant, {
      actor: system,
      clientId,
      userId,
      profile: "admin",
      permissions: ["pedidos:read"],
    });
    await expect(
      t.mutation(internal.accessSchema.set, {
        actor: system,
        clientId,
        ...accessSchema,
        profiles: accessSchema.profiles.filter((p) => p.key !== "admin"),
      }),
    ).rejects.toThrow(/SCHEMA_IN_USE/);
    await expect(
      t.mutation(internal.accessSchema.set, {
        actor: system,
        clientId,
        ...accessSchema,
        permissions: [{ key: "somente_leitura" }],
      }),
    ).rejects.toThrow(/SCHEMA_IN_USE/);
    // acrescentar é livre
    await t.mutation(internal.accessSchema.set, {
      actor: system,
      clientId,
      ...accessSchema,
      permissions: [...accessSchema.permissions, { key: "extra" }],
    });
  });
});

describe("permissões aceitas por perfil", () => {
  async function setupComRestricao() {
    const base = await setup();
    await base.t.mutation(internal.accessSchema.set, {
      actor: system,
      clientId: base.clientId,
      ...accessSchema,
      profiles: [
        { key: "admin", dimensions: [] },
        {
          key: "gerente",
          dimensions: ["regional"],
          permissions: ["pedidos:read", "somente_leitura"],
        },
        { key: "vendedor", dimensions: ["regional", "loja"], permissions: ["pedidos:read"] },
      ],
    });
    return base;
  }

  test("perfil com lista só aceita as permissões dela; sem lista aceita todas", async () => {
    const { t, clientId, userId, sul, lojaSul } = await setupComRestricao();
    await t.mutation(internal.grants.grant, {
      actor: system,
      clientId,
      userId,
      profile: "gerente",
      permissions: ["somente_leitura"],
      dimensions: [{ dimension: "regional", entityId: sul }],
    });
    await expect(
      t.mutation(internal.grants.grant, {
        actor: system,
        clientId,
        userId,
        profile: "vendedor",
        permissions: ["somente_leitura"],
        dimensions: [
          { dimension: "regional", entityId: sul },
          { dimension: "loja", entityId: lojaSul },
        ],
      }),
    ).rejects.toThrow(/PERMISSION_NOT_IN_PROFILE/);
  });

  test("schema recusa perfil citando permissão que não existe", async () => {
    const { t, clientId } = await setup();
    await expect(
      t.mutation(internal.accessSchema.set, {
        actor: system,
        clientId,
        ...accessSchema,
        profiles: [{ key: "admin", dimensions: [], permissions: ["nao_existe"] }],
      }),
    ).rejects.toThrow(/UNKNOWN_PERMISSION/);
  });
});

describe("grantPermissions (leitura legada)", () => {
  test("lê permissions novo ou faz união de scopes e modifiers em documento legado", async () => {
    const { grantPermissions } = await import("./lib/grantInput");
    expect(grantPermissions({ permissions: ["a", "b"] })).toEqual(["a", "b"]);
    expect(grantPermissions({ permissions: [], scopes: ["legado"] })).toEqual([]);
    expect(
      grantPermissions({
        scopes: ["pedidos:write", "pedidos:read"],
        modifiers: ["somente_leitura", "pedidos:read"],
      }),
    ).toEqual(["pedidos:read", "pedidos:write", "somente_leitura"]);
    expect(grantPermissions({})).toEqual([]);
  });

  test("setForUserClient reconhece grant legado existente e não duplica nem perde", async () => {
    const { t, tenantId, clientId, userId } = await setup();
    const legacyId = await t.run((ctx) =>
      ctx.db.insert("grants", {
        tenantId,
        clientId,
        userId,
        profile: "admin",
        scopes: ["pedidos:read"],
        modifiers: ["somente_leitura"],
        dimensions: [],
      }),
    );
    await t.mutation(internal.grants.setForUserClient, {
      actor: system,
      clientId,
      userId,
      grants: [{ profile: "admin", permissions: ["pedidos:read", "somente_leitura"] }],
    });
    const list = await t.query(internal.grants.listForUserClient, { userId, clientId });
    expect(list).toHaveLength(1);
    expect(list[0]?._id).toBe(legacyId);
  });
});

describe("grants.setForUserClient", () => {
  const list = (
    t: Awaited<ReturnType<typeof setup>>["t"],
    userId: Id<"users">,
    clientId: Id<"clients">,
  ) => t.query(internal.grants.listForUserClient, { userId, clientId });

  test("troca perfil exclusivo por outro numa só operação e sobe o gv uma vez", async () => {
    const { t, clientId, userId, sul } = await setup();
    await t.mutation(internal.grants.grant, { actor: system, clientId, userId, profile: "admin" });
    const gvAntes = await t.query(internal.grants.getVersion, { userId, clientId });
    await t.mutation(internal.grants.setForUserClient, {
      actor: system,
      clientId,
      userId,
      grants: [{ profile: "gerente", dimensions: [{ dimension: "regional", entityId: sul }] }],
    });
    const depois = await list(t, userId, clientId);
    expect(depois.map((g) => g.profile)).toEqual(["gerente"]);
    expect(await t.query(internal.grants.getVersion, { userId, clientId })).toBe(gvAntes + 1);
  });

  test("mantém o grant que não mudou e acrescenta o novo", async () => {
    const { t, clientId, userId, sul, norte } = await setup();
    const g1 = await t.mutation(internal.grants.grant, {
      actor: system,
      clientId,
      userId,
      profile: "gerente",
      dimensions: [{ dimension: "regional", entityId: sul }],
    });
    await t.mutation(internal.grants.setForUserClient, {
      actor: system,
      clientId,
      userId,
      grants: [
        { profile: "gerente", dimensions: [{ dimension: "regional", entityId: sul }] },
        { profile: "gerente", dimensions: [{ dimension: "regional", entityId: norte }] },
      ],
    });
    const depois = await list(t, userId, clientId);
    expect(depois).toHaveLength(2);
    expect(depois.some((g) => g._id === g1)).toBe(true);
  });

  test("lista vazia revoga tudo", async () => {
    const { t, clientId, userId } = await setup();
    await t.mutation(internal.grants.grant, { actor: system, clientId, userId, profile: "admin" });
    await t.mutation(internal.grants.setForUserClient, {
      actor: system,
      clientId,
      userId,
      grants: [],
    });
    expect(await list(t, userId, clientId)).toHaveLength(0);
  });

  test("conjunto com conflito é recusado e nada muda", async () => {
    const { t, clientId, userId, sul } = await setup();
    await t.mutation(internal.grants.grant, { actor: system, clientId, userId, profile: "admin" });
    await expect(
      t.mutation(internal.grants.setForUserClient, {
        actor: system,
        clientId,
        userId,
        grants: [
          { profile: "admin" },
          { profile: "gerente", dimensions: [{ dimension: "regional", entityId: sul }] },
        ],
      }),
    ).rejects.toThrow(/EXCLUSIVE_CONFLICT/);
    expect((await list(t, userId, clientId)).map((g) => g.profile)).toEqual(["admin"]);
  });
});

describe("setUserClientGrants com batchId", () => {
  test("marca a auditoria como lote, com o id do lote", async () => {
    const { t, clientId, userId } = await setup();
    await t.run(async (ctx) => {
      const { setUserClientGrants } = await import("./grants");
      await setUserClientGrants(ctx, {
        actor: system,
        clientId,
        userId,
        grants: [{ profile: "admin" }],
        batchId: "lote-1",
      });
    });
    const audit = await t.run((ctx) => ctx.db.query("auditLog").collect());
    const created = audit.find((e) => e.action === "grant.created");
    expect(created?.details).toMatchObject({ source: "bulk", batchId: "lote-1" });
  });
});
