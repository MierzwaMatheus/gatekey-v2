// Cenário de gestão delegada: app com unidades (lojas A e B) e setores dentro delas; a gestora
// gerencia só a loja A.
import { internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import type { GrantInput } from "../../convex/grants";
import type { createAuthTest } from "../auth/setup";
import { createOidcTest } from "../oidc/setup";

const system = { type: "system" as const };

export type ScopeTest = Awaited<ReturnType<typeof createScopeTest>>;

export async function createScopeTest(
  harness: ReturnType<typeof createAuthTest> = createOidcTest(),
) {
  const { root } = harness;
  const user = async (): Promise<Id<"users">> =>
    await root.mutation(internal.users.createUser, {
      method: { name: "emailPassword", profile: {} },
    });
  const tenantId = await root.mutation(internal.tenants.create, {
    actor: system,
    slug: "varejo",
    name: "Varejo",
  });
  for (const key of ["loja", "setor"]) {
    await root.mutation(internal.entities.createType, { actor: system, tenantId, key, name: key });
  }
  const entity = async (type: string, name: string, parentId?: Id<"entities">) =>
    await root.mutation(internal.entities.create, {
      actor: system,
      tenantId,
      type,
      name,
      parentId,
    });
  const lojaA = await entity("loja", "Loja A");
  const lojaB = await entity("loja", "Loja B");
  const setorA = await entity("setor", "Setor A", lojaA);
  const setorA2 = await entity("setor", "Setor A2", lojaA);
  const setorB = await entity("setor", "Setor B", lojaB);

  const clientId = await root.mutation(internal.clients.create, {
    actor: system,
    tenantId,
    name: "Vendas",
    publicId: "vendas",
    type: "public",
    redirectUris: ["https://vendas.exemplo.com/callback"],
  });
  const schema = {
    profiles: [
      { key: "dono", dimensions: [], managesUsers: true },
      { key: "gerente", dimensions: ["unidade"], managesUsers: true, exclusive: false },
      {
        key: "vendedor",
        dimensions: ["unidade", "setor"],
        multiple: ["setor"],
        exclusive: false,
      },
      { key: "caixa", dimensions: ["unidade"], exclusive: false },
    ],
    permissions: [{ key: "vendas:read" }],
    dimensions: [
      { key: "unidade", entityType: "loja" },
      { key: "setor", entityType: "setor", dependsOn: "unidade" },
    ],
  };
  await root.mutation(internal.accessSchema.set, { actor: system, clientId, ...schema });

  const grant = async (userId: Id<"users">, input: GrantInput) =>
    await root.mutation(internal.grants.grant, { actor: system, clientId, userId, ...input });
  const setInvite = async (inviteId: Id<"tenantInvites">, grants: GrantInput[]) =>
    await root.mutation(internal.tenantInvites.setPendingAccess, {
      actor: system,
      inviteId,
      clientId,
      grants,
    });
  const invite = async (email: string, grants: GrantInput[]) => {
    const { inviteId } = await root.mutation(internal.tenantInvites.create, {
      actor: system,
      tenantId,
      email,
      tokenHash: `hash-${email}`,
    });
    await setInvite(inviteId, grants);
    return inviteId;
  };

  const managerA = await user();
  await grant(managerA, {
    profile: "gerente",
    dimensions: [{ dimension: "unidade", entityId: lojaA }],
  });

  return {
    harness,
    root,
    tenantId,
    clientId,
    schema,
    lojaA,
    lojaB,
    setorA,
    setorA2,
    setorB,
    managerA,
    user,
    entity,
    grant,
    invite,
    setInvite,
    member: async (userId: Id<"users">) => {
      await root.run(async (ctx) => {
        await ctx.db.insert("tenantMembers", { tenantId, userId, role: "member" });
      });
    },
    bulkAdd: async (
      lines: ({
        target: { userId: Id<"users"> } | { inviteId: Id<"tenantInvites"> };
      } & GrantInput)[],
    ) =>
      await root.mutation(internal.bulkAccess.applyAdd, {
        actor: system,
        clientId,
        lines: lines.map(({ target, ...g }) => ({ target, grant: g })),
      }),
    bulkRevokeUsers: async (users: Id<"users">[]) => {
      const items = await root.run(async (ctx) => {
        const out: { grantId: Id<"grants"> }[] = [];
        for (const userId of users) {
          for (const g of await ctx.db
            .query("grants")
            .withIndex("by_user_client", (q) => q.eq("userId", userId).eq("clientId", clientId))
            .collect()) {
            out.push({ grantId: g._id });
          }
        }
        return out;
      });
      await root.mutation(internal.bulkAccess.applyRevoke, { actor: system, clientId, items });
    },
    /** Grants e convites como eram antes dos índices de apoio existirem. */
    forgetIndex: async () => {
      await root.run(async (ctx) => {
        for (const r of await ctx.db.query("grantEntities").collect()) {
          await ctx.db.delete("grantEntities", r._id);
        }
        for (const r of await ctx.db.query("pendingAccessEntities").collect()) {
          await ctx.db.delete("pendingAccessEntities", r._id);
        }
      });
    },
    backfill: async () => await root.action(internal.lookupBackfill.run, {}),
  };
}
