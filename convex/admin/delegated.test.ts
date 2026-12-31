import { ConvexError } from "convex/values";
import { describe, expect, test } from "vitest";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import {
  createAuthTest,
  extractEmailCode,
  sentEmails,
  sessionIdentity,
} from "../../tests/auth/setup";

const PASSWORD = "correct-horse-battery-staple-42!";
const system = { type: "system" as const };

async function createVerifiedUser(
  t: ReturnType<typeof createAuthTest>["client"],
  root: ReturnType<typeof createAuthTest>["root"],
  email: string,
) {
  const signUp = await t.mutation(api.auth.signUpWithEmailPassword, { email, password: PASSWORD });
  if (!signUp.success) throw new Error(`signUp failed for ${email}`);
  const emails = await sentEmails(root);
  const matching = [...emails].reverse().find((e) => e.to.includes(email));
  if (!matching) throw new Error(`no verification email for ${email}`);
  const verified = await t.mutation(api.auth.completeSignUpWithEmailPassword, {
    emailCode: extractEmailCode(matching),
    browserSecret: signUp.browserSecret,
  });
  if (verified.status !== "complete") throw new Error(`verify failed for ${email}`);
  return {
    userId: verified.tokens.userId as Id<"users">,
    identity: sessionIdentity(verified.tokens),
  };
}

const errorCode = (err: unknown) =>
  err instanceof ConvexError ? (err.data as { code?: string })?.code : undefined;

async function setup() {
  const { root, client: t } = createAuthTest();
  const rootUser = await createVerifiedUser(t, root, "root@inbot.com.br");
  const adminAzul = await createVerifiedUser(t, root, "admin-azul@azul.com");
  const userAzul = await createVerifiedUser(t, root, "user-azul@azul.com");
  const userVerde = await createVerifiedUser(t, root, "user-verde@verde.com");
  const userOtherApp = await createVerifiedUser(t, root, "user-inskills@inbot.com.br");
  const estranho = await createVerifiedUser(t, root, "estranho@fora.com");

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

  const intableId = await root.mutation(internal.clients.create, {
    actor: system,
    tenantId,
    name: "InTable",
    publicId: "intable",
    type: "public",
    redirectUris: ["https://intable.inbot.com.br/callback"],
  });
  const inskillsId = await root.mutation(internal.clients.create, {
    actor: system,
    tenantId,
    name: "InSkills",
    publicId: "inskills",
    type: "public",
    redirectUris: ["https://skills.inbot.com.br/callback"],
  });

  await root.mutation(internal.accessSchema.set, {
    actor: system,
    clientId: intableId,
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
    permissions: [],
    dimensions: [
      { key: "empresa", name: "Empresa", entityType: "empresa" },
      { key: "area", name: "Área", entityType: "area", dependsOn: "empresa" },
    ],
  });
  await root.mutation(internal.accessSchema.set, {
    actor: system,
    clientId: inskillsId,
    profiles: [{ key: "usuario", name: "Usuário", dimensions: [] }],
    permissions: [],
    dimensions: [],
  });

  await root.mutation(internal.grants.grant, {
    actor: system,
    clientId: intableId,
    userId: rootUser.userId,
    profile: "root",
  });
  await root.mutation(internal.grants.grant, {
    actor: system,
    clientId: intableId,
    userId: adminAzul.userId,
    profile: "admin",
    dimensions: [{ dimension: "empresa", entityId: empAzul }],
  });
  await root.mutation(internal.grants.grant, {
    actor: system,
    clientId: intableId,
    userId: userAzul.userId,
    profile: "acesso",
    dimensions: [
      { dimension: "empresa", entityId: empAzul },
      { dimension: "area", entityId: areaAzulRh },
    ],
  });
  await root.mutation(internal.grants.grant, {
    actor: system,
    clientId: intableId,
    userId: userVerde.userId,
    profile: "acesso",
    dimensions: [
      { dimension: "empresa", entityId: empVerde },
      { dimension: "area", entityId: areaVerdeRh },
    ],
  });
  await root.mutation(internal.grants.grant, {
    actor: system,
    clientId: inskillsId,
    userId: userOtherApp.userId,
    profile: "usuario",
  });

  return {
    root,
    t,
    tenantId,
    intableId,
    inskillsId,
    rootUser,
    adminAzul,
    userAzul,
    userVerde,
    userOtherApp,
    estranho,
    empAzul,
    empVerde,
    areaAzulRh,
    areaVerdeRh,
  };
}

describe("admin/delegated (gestão delegada por managesUsers)", () => {
  test("admin da Empresa Azul vê apenas usuários e entidades da Empresa Azul", async () => {
    const {
      t,
      intableId,
      adminAzul,
      userAzul,
      userVerde,
      userOtherApp,
      estranho,
      empAzul,
      areaAzulRh,
    } = await setup();

    const asAdminAzul = t.withIdentity(adminAzul.identity);
    const managed = await asAdminAzul.query(api.admin.delegated.myManagedApps, {});
    expect(managed).toHaveLength(1);
    expect(managed[0]?.client._id).toBe(intableId);
    expect(managed[0]?.scopeKind).toBe("scoped");

    const listed = await asAdminAzul.query(api.admin.delegated.listUsers, { clientId: intableId });
    const ids = listed.map((u) => u.userId);
    expect(ids).toContain(adminAzul.userId);
    expect(ids).toContain(userAzul.userId);
    expect(ids).not.toContain(userVerde.userId);
    expect(ids).not.toContain(userOtherApp.userId);

    // A tela carrega por páginas; o resultado é o mesmo.
    const page = await asAdminAzul.query(api.admin.delegated.listUsersPage, {
      clientId: intableId,
      limit: 100,
    });
    expect(page.nextCursor).toBeNull();
    expect(page.users.map((u) => u.userId).sort()).toEqual([...ids].sort());
    const invitesPage = await asAdminAzul.query(api.admin.delegated.listInvitesPage, {
      clientId: intableId,
    });
    expect(invitesPage).toEqual({ invites: [], nextCursor: null });
    await expect(
      t
        .withIdentity(estranho.identity)
        .query(api.admin.delegated.listUsersPage, { clientId: intableId }),
    ).rejects.toThrow();

    const entities = await asAdminAzul.query(api.admin.delegated.listScopedEntities, {
      clientId: intableId,
    });
    expect(entities.map((e) => e._id).sort()).toEqual([areaAzulRh, empAzul].sort());

    // Usuário sem managesUsers é bloqueado
    const asEstranho = t.withIdentity(estranho.identity);
    await expect(
      asEstranho.query(api.admin.delegated.listUsers, { clientId: intableId }),
    ).rejects.toThrow();
  });

  test("admin da Empresa Azul pode alterar grants na Azul e convidar novo usuário, mas não pode conceder Root nem outra empresa", async () => {
    const { t, intableId, adminAzul, userVerde, userOtherApp, empAzul, empVerde, areaAzulRh } =
      await setup();

    const asAdminAzul = t.withIdentity(adminAzul.identity);

    // Tentativa de dar Root falha com FORBIDDEN
    await expect(
      asAdminAzul.mutation(api.admin.delegated.setUserAccess, {
        clientId: intableId,
        userId: userOtherApp.userId,
        grants: [{ profile: "root" }],
      }),
    ).rejects.toSatisfy((e: unknown) => errorCode(e) === "FORBIDDEN");

    // Tentativa de dar Empresa Verde falha com FORBIDDEN
    await expect(
      asAdminAzul.mutation(api.admin.delegated.setUserAccess, {
        clientId: intableId,
        userId: userVerde.userId,
        grants: [{ profile: "admin", dimensions: [{ dimension: "empresa", entityId: empVerde }] }],
      }),
    ).rejects.toSatisfy((e: unknown) => errorCode(e) === "FORBIDDEN");

    // Tentativa de editar os próprios acessos falha com FORBIDDEN
    await expect(
      asAdminAzul.mutation(api.admin.delegated.setUserAccess, {
        clientId: intableId,
        userId: adminAzul.userId,
        grants: [{ profile: "admin", dimensions: [{ dimension: "empresa", entityId: empAzul }] }],
      }),
    ).rejects.toSatisfy((e: unknown) => errorCode(e) === "FORBIDDEN");

    // Tentativa de IDOR: editar usuário fora do escopo (sem grant na Azul) via userId falha com FORBIDDEN
    await expect(
      asAdminAzul.mutation(api.admin.delegated.setUserAccess, {
        clientId: intableId,
        userId: userVerde.userId,
        grants: [{ profile: "admin", dimensions: [{ dimension: "empresa", entityId: empAzul }] }],
      }),
    ).rejects.toSatisfy((e: unknown) => errorCode(e) === "FORBIDDEN");

    // Convidar alguém que já é do tenant (user-inskills@inbot.com.br) pelo e-mail exato concede direto na Azul
    const grantExisting = await asAdminAzul.action(api.admin.delegated.inviteOrGrant, {
      clientId: intableId,
      email: "user-inskills@inbot.com.br",
      grants: [
        {
          profile: "acesso",
          dimensions: [
            { dimension: "empresa", entityId: empAzul },
            { dimension: "area", entityId: areaAzulRh },
          ],
        },
      ],
    });
    expect(grantExisting.kind).toBe("granted");

    // Convidar alguém novo cria convite com acesso pendente na Azul e aparece na lista de convites
    const invited = await asAdminAzul.action(api.admin.delegated.inviteOrGrant, {
      clientId: intableId,
      email: "novo@azul.com",
      name: "Novo Azul",
      grants: [
        {
          profile: "acesso",
          dimensions: [
            { dimension: "empresa", entityId: empAzul },
            { dimension: "area", entityId: areaAzulRh },
          ],
        },
      ],
    });
    expect(invited.kind).toBe("invited");

    const invites = await asAdminAzul.query(api.admin.delegated.listInvites, {
      clientId: intableId,
    });
    expect(invites).toHaveLength(1);
    expect(invites[0]?.email).toBe("novo@azul.com");
  });

  test("Root (managesUsers sem dimensões) vê e gerencia todas as empresas no InTable", async () => {
    const { t, intableId, rootUser, userAzul, userVerde, estranho, empAzul, empVerde } =
      await setup();

    const asRoot = t.withIdentity(rootUser.identity);
    const listed = await asRoot.query(api.admin.delegated.listUsers, { clientId: intableId });
    const ids = listed.map((u) => u.userId);
    expect(ids).toContain(userAzul.userId);
    expect(ids).toContain(userVerde.userId);

    const entities = await asRoot.query(api.admin.delegated.listScopedEntities, {
      clientId: intableId,
    });
    const entIds = entities.map((e) => e._id);
    expect(entIds).toContain(empAzul);
    expect(entIds).toContain(empVerde);

    // Mesmo Root (full) não pode atribuir acesso direto via userId para alguém de fora do tenant
    await expect(
      asRoot.mutation(api.admin.delegated.setUserAccess, {
        clientId: intableId,
        userId: estranho.userId,
        grants: [{ profile: "admin", dimensions: [{ dimension: "empresa", entityId: empAzul }] }],
      }),
    ).rejects.toThrow();
  });
});
