// Regras do JSON de acesso no nível do inuser (#26): perfil exclusivo declarado,
// várias entidades por dimensão, modificador que exige outro e "pelo menos um".
// Exemplo real: o InSkills (root | admin | acesso por departamentos + homologação + edição).
import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const system = { type: "system" as const };

const inskills = {
  profiles: [
    {
      key: "root",
      name: "Root",
      dimensions: [],
      exclusive: true,
      atLeastOne: true,
      managesUsers: true,
    },
    { key: "admin", name: "Admin", dimensions: [], exclusive: true },
    {
      key: "acesso",
      name: "Acesso",
      dimensions: ["departamento"],
      multiple: ["departamento"],
      modifiers: ["homologacao", "editor"],
      exclusive: true,
    },
  ],
  scopes: [],
  modifiers: [
    { key: "homologacao", description: "Vê homologação" },
    { key: "editor", description: "Edita e publica", requires: "homologacao" },
  ],
  dimensions: [{ key: "departamento", name: "Departamentos", entityType: "departamento" }],
};

async function setup() {
  const t = convexTest(schema, modules);
  const tenantId = await t.mutation(internal.tenants.create, {
    actor: system,
    slug: "mmlo",
    name: "mmlo",
  });
  await t.mutation(internal.entities.createType, {
    actor: system,
    tenantId,
    key: "departamento",
    name: "Departamento",
  });
  const dep = (name: string) =>
    t.mutation(internal.entities.create, { actor: system, tenantId, type: "departamento", name });
  const rh = await dep("RH");
  const fin = await dep("Financeiro");
  const clientId = await t.mutation(internal.clients.create, {
    actor: system,
    tenantId,
    name: "InSkills",
    publicId: "inskills",
    type: "public",
    redirectUris: ["https://skills.test/cb"],
  });
  await t.mutation(internal.accessSchema.set, { actor: system, clientId, ...inskills });
  const newUser = () => t.run((ctx) => ctx.db.insert("users", { createdAt: Date.now() }));
  return { t, clientId, rh, fin, ana: await newUser(), bia: await newUser() };
}

const set = (
  t: Awaited<ReturnType<typeof setup>>["t"],
  clientId: Id<"clients">,
  userId: Id<"users">,
  grants: unknown[],
) =>
  t.mutation(internal.grants.setForUserClient, {
    actor: system,
    clientId,
    userId,
    grants: grants as never,
  });

describe("JSON de acesso no nível do inuser", () => {
  test("um acesso com vários departamentos, homologação e edição", async () => {
    const { t, clientId, ana, rh, fin } = await setup();
    await set(t, clientId, ana, [
      {
        profile: "acesso",
        modifiers: ["homologacao", "editor"],
        dimensions: [
          { dimension: "departamento", entityId: rh },
          { dimension: "departamento", entityId: fin },
        ],
      },
    ]);
    const grants = await t.query(internal.grants.listForUserClient, { userId: ana, clientId });
    expect(grants).toHaveLength(1);
    expect(grants[0]!.dimensions).toHaveLength(2);
  });

  test("dimensão sem 'multiple' não aceita duas entidades", async () => {
    const { t, clientId, ana, rh, fin } = await setup();
    await t.mutation(internal.accessSchema.set, {
      actor: system,
      clientId,
      ...inskills,
      profiles: inskills.profiles.map((p) => (p.key === "acesso" ? { ...p, multiple: [] } : p)),
    });
    await expect(
      set(t, clientId, ana, [
        {
          profile: "acesso",
          dimensions: [
            { dimension: "departamento", entityId: rh },
            { dimension: "departamento", entityId: fin },
          ],
        },
      ]),
    ).rejects.toThrow(/UNEXPECTED_DIMENSION/);
  });

  test("edição sem homologação é recusada", async () => {
    const { t, clientId, ana, rh } = await setup();
    await expect(
      set(t, clientId, ana, [
        {
          profile: "acesso",
          modifiers: ["editor"],
          dimensions: [{ dimension: "departamento", entityId: rh }],
        },
      ]),
    ).rejects.toThrow(/MODIFIER_REQUIRES/);
  });

  test("perfil com dimensão marcado como exclusivo não convive com outro", async () => {
    const { t, clientId, ana, rh, fin } = await setup();
    await expect(
      set(t, clientId, ana, [
        { profile: "acesso", dimensions: [{ dimension: "departamento", entityId: rh }] },
        { profile: "acesso", dimensions: [{ dimension: "departamento", entityId: fin }] },
      ]),
    ).rejects.toThrow(/EXCLUSIVE_CONFLICT/);
  });

  test("o app não fica sem root", async () => {
    const { t, clientId, ana, bia } = await setup();
    await set(t, clientId, ana, [{ profile: "root" }]);
    await expect(set(t, clientId, ana, [{ profile: "admin" }])).rejects.toThrow(/LAST_HOLDER/);
    await expect(set(t, clientId, ana, [])).rejects.toThrow(/LAST_HOLDER/);
    // Com outro root, pode.
    await set(t, clientId, bia, [{ profile: "root" }]);
    await set(t, clientId, ana, [{ profile: "admin" }]);
  });

  test("o último root também não sai pela revogação avulsa", async () => {
    const { t, clientId, ana } = await setup();
    await set(t, clientId, ana, [{ profile: "root" }]);
    const [g] = await t.query(internal.grants.listForUserClient, { userId: ana, clientId });
    await expect(
      t.mutation(internal.grants.revoke, { actor: system, grantId: g!._id }),
    ).rejects.toThrow(/LAST_HOLDER/);
  });

  test("JSON inválido: requires, multiple e exclusive coerentes", async () => {
    const { t, clientId } = await setup();
    const bad = async (patch: Partial<typeof inskills>) =>
      await expect(
        t.mutation(internal.accessSchema.set, { actor: system, clientId, ...inskills, ...patch }),
      ).rejects.toThrow();
    await bad({ modifiers: [{ key: "editor", description: "x", requires: "nao_existe" }] });
    await bad({
      profiles: [{ key: "x", name: "X", dimensions: [], multiple: ["departamento"] } as never],
    });
  });
});

describe("permissões que vêm com o perfil", () => {
  async function shortApp() {
    const t = convexTest(schema, modules);
    const tenantId = await t.mutation(internal.tenants.create, {
      actor: system,
      slug: "mmlo",
      name: "mmlo",
    });
    const clientId = await t.mutation(internal.clients.create, {
      actor: system,
      tenantId,
      name: "MY·SHORT",
      publicId: "myshort",
      type: "public",
      redirectUris: ["https://short.mmlo.app/callback"],
    });
    await t.mutation(internal.accessSchema.set, {
      actor: system,
      clientId,
      profiles: [
        { key: "usuario", dimensions: [], defaultScopes: ["links:read", "links:write"] },
        { key: "leitor", dimensions: [], defaultScopes: ["links:read"] },
      ],
      scopes: [{ key: "links:read" }, { key: "links:write" }],
      modifiers: [],
      dimensions: [],
    });
    const userId = await t.run((ctx) => ctx.db.insert("users", { createdAt: Date.now() }));
    return { t, clientId, userId };
  }

  test("grant só com o perfil recebe as permissões do perfil", async () => {
    const { t, clientId, userId } = await shortApp();
    await t.mutation(internal.grants.setForUserClient, {
      actor: system,
      clientId,
      userId,
      grants: [{ profile: "usuario" }],
    });
    const [g] = await t.query(internal.grants.listForUserClient, { userId, clientId });
    expect(g!.scopes).toEqual(["links:read", "links:write"]);
  });

  test("permissões explícitas valem no lugar das do perfil", async () => {
    const { t, clientId, userId } = await shortApp();
    await t.mutation(internal.grants.setForUserClient, {
      actor: system,
      clientId,
      userId,
      grants: [{ profile: "usuario", scopes: ["links:read"] }],
    });
    const [g] = await t.query(internal.grants.listForUserClient, { userId, clientId });
    expect(g!.scopes).toEqual(["links:read"]);
  });

  test("JSON com permissão do perfil que o app não tem é recusado", async () => {
    const { t, clientId } = await shortApp();
    await expect(
      t.mutation(internal.accessSchema.set, {
        actor: system,
        clientId,
        profiles: [{ key: "usuario", dimensions: [], defaultScopes: ["nao:existe"] }],
        scopes: [{ key: "links:read" }],
        modifiers: [],
        dimensions: [],
      }),
    ).rejects.toThrow(/UNKNOWN_SCOPE/);
  });

  test("dimensão pai com multiple aceita dimensão dependente de qualquer pai selecionado", async () => {
    const t = convexTest(schema, modules);
    const tenantId = await t.mutation(internal.tenants.create, {
      actor: system,
      slug: "acme",
      name: "Acme",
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
    const empA = await t.mutation(internal.entities.create, {
      actor: system,
      tenantId,
      type: "empresa",
      name: "Empresa A",
    });
    const empB = await t.mutation(internal.entities.create, {
      actor: system,
      tenantId,
      type: "empresa",
      name: "Empresa B",
    });
    const areaA = await t.mutation(internal.entities.create, {
      actor: system,
      tenantId,
      type: "area",
      name: "Área A1",
      parentId: empA,
    });
    const areaB = await t.mutation(internal.entities.create, {
      actor: system,
      tenantId,
      type: "area",
      name: "Área B1",
      parentId: empB,
    });
    const empC = await t.mutation(internal.entities.create, {
      actor: system,
      tenantId,
      type: "empresa",
      name: "Empresa C",
    });
    const areaC = await t.mutation(internal.entities.create, {
      actor: system,
      tenantId,
      type: "area",
      name: "Área C1",
      parentId: empC,
    });
    const clientId = await t.mutation(internal.clients.create, {
      actor: system,
      tenantId,
      name: "InTable",
      publicId: "intable",
      type: "public",
      redirectUris: ["https://intable.test/cb"],
    });
    await t.mutation(internal.accessSchema.set, {
      actor: system,
      clientId,
      profiles: [
        {
          key: "gestor",
          dimensions: ["empresa", "area"],
          multiple: ["empresa", "area"],
        },
      ],
      scopes: [],
      modifiers: [],
      dimensions: [
        { key: "empresa", entityType: "empresa" },
        { key: "area", entityType: "area", dependsOn: "empresa" },
      ],
    });
    const userId = await t.run((ctx) => ctx.db.insert("users", { createdAt: Date.now() }));
    await set(t, clientId, userId, [
      {
        profile: "gestor",
        dimensions: [
          { dimension: "empresa", entityId: empA },
          { dimension: "empresa", entityId: empB },
          { dimension: "area", entityId: areaA },
          { dimension: "area", entityId: areaB },
        ],
      },
    ]);
    const [grant] = await t.query(internal.grants.listForUserClient, { userId, clientId });
    expect(grant!.dimensions).toHaveLength(4);

    await expect(
      set(t, clientId, userId, [
        {
          profile: "gestor",
          dimensions: [
            { dimension: "empresa", entityId: empA },
            { dimension: "area", entityId: areaC },
          ],
        },
      ]),
    ).rejects.toThrow(/DEPENDENCY_MISMATCH/);
  });
});
