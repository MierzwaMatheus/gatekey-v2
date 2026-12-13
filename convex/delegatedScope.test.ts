import { describe, expect, test } from "vitest";
import { internal } from "./_generated/api";
import { createAuthTest } from "../tests/auth/setup";
import {
  grantCoveredByManager,
  listManagedClientsByUser,
  mergeScopedGrants,
  resolveClientManagerScope,
} from "./delegatedScope";
import { getAccessSchema } from "./accessSchema";

const system = { type: "system" as const };
const registerUser = (root: ReturnType<typeof createAuthTest>["root"]) =>
  root.mutation(internal.users.createUser, { method: { name: "emailPassword", profile: {} } });

async function setupInTable() {
  const { root } = createAuthTest();
  const rootUser = await registerUser(root);
  const adminAzul = await registerUser(root);
  const acessoAzul = await registerUser(root);
  const estranho = await registerUser(root);

  const tenantId = await root.mutation(internal.tenants.create, {
    actor: system,
    slug: "inbot",
    name: "InBot",
  });
  await root.mutation(internal.entities.createType, {
    actor: system,
    tenantId,
    key: "empresa",
    name: "Empresa",
  });
  await root.mutation(internal.entities.createType, {
    actor: system,
    tenantId,
    key: "area",
    name: "Área",
  });
  const empAzul = await root.mutation(internal.entities.create, {
    actor: system,
    tenantId,
    type: "empresa",
    name: "Empresa Azul",
  });
  const empVerde = await root.mutation(internal.entities.create, {
    actor: system,
    tenantId,
    type: "empresa",
    name: "Empresa Verde",
  });
  const areaAzulRh = await root.mutation(internal.entities.create, {
    actor: system,
    tenantId,
    type: "area",
    name: "RH Azul",
    parentId: empAzul,
  });
  const areaVerdeRh = await root.mutation(internal.entities.create, {
    actor: system,
    tenantId,
    type: "area",
    name: "RH Verde",
    parentId: empVerde,
  });

  const clientId = await root.mutation(internal.clients.create, {
    actor: system,
    tenantId,
    name: "InTable",
    publicId: "intable",
    type: "public",
    redirectUris: ["https://intable.inbot.com.br/callback"],
  });

  await root.mutation(internal.accessSchema.set, {
    actor: system,
    clientId,
    profiles: [
      {
        key: "root",
        name: "Root",
        dimensions: [],
        exclusive: true,
        atLeastOne: true,
        managesUsers: true,
      },
      {
        key: "admin",
        name: "Administrador da empresa",
        dimensions: ["empresa"],
        exclusive: false,
        managesUsers: true,
      },
      {
        key: "acesso",
        name: "Acesso por área",
        dimensions: ["empresa", "area"],
        multiple: ["area"],
        exclusive: false,
      },
    ],
    permissions: [
      { key: "dados:read" },
      { key: "dados:write" },
      { key: "faturamento:write" },
    ],
    dimensions: [
      { key: "empresa", name: "Empresa", entityType: "empresa" },
      { key: "area", name: "Área", entityType: "area", dependsOn: "empresa" },
    ],
  });

  await root.mutation(internal.grants.grant, {
    actor: system,
    clientId,
    userId: rootUser,
    profile: "root",
  });
  await root.mutation(internal.grants.grant, {
    actor: system,
    clientId,
    userId: adminAzul,
    profile: "admin",
    permissions: ["dados:read", "dados:write"],
    dimensions: [{ dimension: "empresa", entityId: empAzul }],
  });
  await root.mutation(internal.grants.grant, {
    actor: system,
    clientId,
    userId: acessoAzul,
    profile: "acesso",
    dimensions: [
      { dimension: "empresa", entityId: empAzul },
      { dimension: "area", entityId: areaAzulRh },
    ],
  });

  return {
    root,
    tenantId,
    clientId,
    rootUser,
    adminAzul,
    acessoAzul,
    estranho,
    empAzul,
    empVerde,
    areaAzulRh,
    areaVerdeRh,
  };
}

describe("delegatedScope", () => {
  test("resolveClientManagerScope distingue full (root/tenantAdmin), scoped (admin de empresa) e none (sem managesUsers ou suspenso)", async () => {
    const { root, clientId, rootUser, adminAzul, acessoAzul, estranho } = await setupInTable();

    await root.run(async (ctx) => {
      expect((await resolveClientManagerScope(ctx, rootUser, clientId)).kind).toBe("full");
      const scoped = await resolveClientManagerScope(ctx, adminAzul, clientId);
      expect(scoped.kind).toBe("scoped");
      if (scoped.kind === "scoped") {
        expect(scoped.managerGrants).toHaveLength(1);
        expect(scoped.managerGrants[0]?.profile).toBe("admin");
      }
      expect((await resolveClientManagerScope(ctx, acessoAzul, clientId)).kind).toBe("none");
      expect((await resolveClientManagerScope(ctx, estranho, clientId)).kind).toBe("none");
    });

    // Suspenso no client perde o poder de gestão
    await root.mutation(internal.suspension.suspend, {
      actor: system,
      clientId,
      userId: adminAzul,
      reason: "Teste",
    });
    await root.run(async (ctx) => {
      expect((await resolveClientManagerScope(ctx, adminAzul, clientId)).kind).toBe("none");
    });
  });

  test("admin da Empresa Azul cobre admin e acesso na Azul, mas nunca Root nem Empresa Verde", async () => {
    const { root, clientId, adminAzul, empAzul, empVerde, areaAzulRh, areaVerdeRh } =
      await setupInTable();

    await root.run(async (ctx) => {
      const scope = await resolveClientManagerScope(ctx, adminAzul, clientId);
      const schema = (await getAccessSchema(ctx, clientId))!;

      // Próprio perfil na mesma empresa -> permitido
      expect(
        await grantCoveredByManager(
          ctx,
          scope,
          { profile: "admin", dimensions: [{ dimension: "empresa", entityId: empAzul }] },
          schema,
        ),
      ).toBe(true);

      // Perfil inferior (acesso por área) dentro da mesma empresa -> permitido
      expect(
        await grantCoveredByManager(
          ctx,
          scope,
          {
            profile: "acesso",
            dimensions: [
              { dimension: "empresa", entityId: empAzul },
              { dimension: "area", entityId: areaAzulRh },
            ],
          },
          schema,
        ),
      ).toBe(true);

      // Perfil Root (sem dimensões) -> negado
      expect(
        await grantCoveredByManager(ctx, scope, { profile: "root", dimensions: [] }, schema),
      ).toBe(false);

      // Outra empresa (Empresa Verde) -> negado
      expect(
        await grantCoveredByManager(
          ctx,
          scope,
          { profile: "admin", dimensions: [{ dimension: "empresa", entityId: empVerde }] },
          schema,
        ),
      ).toBe(false);
      expect(
        await grantCoveredByManager(
          ctx,
          scope,
          {
            profile: "acesso",
            dimensions: [
              { dimension: "empresa", entityId: empVerde },
              { dimension: "area", entityId: areaVerdeRh },
            ],
          },
          schema,
        ),
      ).toBe(false);

      // Subconjunto das permissões do gestor -> permitido
      expect(
        await grantCoveredByManager(
          ctx,
          scope,
          {
            profile: "acesso",
            permissions: ["dados:read"],
            dimensions: [
              { dimension: "empresa", entityId: empAzul },
              { dimension: "area", entityId: areaAzulRh },
            ],
          },
          schema,
        ),
      ).toBe(true);

      // Permissão fora das que o gestor possui -> negado
      expect(
        await grantCoveredByManager(
          ctx,
          scope,
          {
            profile: "acesso",
            permissions: ["faturamento:write"],
            dimensions: [
              { dimension: "empresa", entityId: empAzul },
              { dimension: "area", entityId: areaAzulRh },
            ],
          },
          schema,
        ),
      ).toBe(false);
      expect(
        await grantCoveredByManager(
          ctx,
          scope,
          {
            profile: "acesso",
            permissions: ["dados:read", "faturamento:write"],
            dimensions: [
              { dimension: "empresa", entityId: empAzul },
              { dimension: "area", entityId: areaAzulRh },
            ],
          },
          schema,
        ),
      ).toBe(false);
    });
  });

  test("mergeScopedGrants preserva grants de outra empresa e bloqueia envio fora do escopo", async () => {
    const { root, clientId, adminAzul, empAzul, empVerde, areaAzulRh, areaVerdeRh } =
      await setupInTable();

    await root.run(async (ctx) => {
      const scope = await resolveClientManagerScope(ctx, adminAzul, clientId);
      const schema = (await getAccessSchema(ctx, clientId))!;

      const existing = [
        {
          profile: "acesso",
          permissions: ["dados:read"],
          dimensions: [
            { dimension: "empresa", entityId: empAzul },
            { dimension: "area", entityId: areaAzulRh },
          ],
        },
        {
          profile: "admin",
          permissions: ["dados:read"],
          dimensions: [{ dimension: "empresa", entityId: empVerde }],
        },
      ];

      // Admin Azul remove o acesso da Azul (envia lista vazia): Verde continua intacto
      const mergedEmpty = await mergeScopedGrants(ctx, scope, existing, [], schema);
      expect(mergedEmpty).toHaveLength(1);
      expect(mergedEmpty[0]?.dimensions?.[0]?.entityId).toBe(empVerde);
      expect(mergedEmpty[0]?.permissions).toEqual(["dados:read"]);

      // Admin Azul tenta enviar grant da Verde -> falha com FORBIDDEN
      await expect(
        mergeScopedGrants(
          ctx,
          scope,
          existing,
          [
            {
              profile: "acesso",
              dimensions: [
                { dimension: "empresa", entityId: empVerde },
                { dimension: "area", entityId: areaVerdeRh },
              ],
            },
          ],
          schema,
        ),
      ).rejects.toThrow(/escopo/);
    });
  });

  test("listManagedClientsByUser lista clients gerenciados pelo usuário fora de tenantMembers admin", async () => {
    const { root, tenantId, clientId, adminAzul, acessoAzul } = await setupInTable();

    await root.run(async (ctx) => {
      const managed = await listManagedClientsByUser(ctx, adminAzul);
      expect(managed).toHaveLength(1);
      expect(managed[0]?.tenantId).toBe(tenantId);
      expect(managed[0]?.client._id).toBe(clientId);
      expect(managed[0]?.scope.kind).toBe("scoped");

      expect(await listManagedClientsByUser(ctx, acessoAzul)).toEqual([]);
    });
  });
});
