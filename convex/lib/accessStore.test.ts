// `grantEntities` e `pendingAccessEntities` andam juntas com grants e convites em todo caminho.
import { describe, expect, test } from "vitest";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { createScopeTest, type ScopeTest } from "../../tests/access/scope";

const system = { type: "system" as const };

/** O índice tem de ser exatamente o que as tabelas de origem dizem. */
async function expectInSync(s: ScopeTest) {
  const { actual, expected } = await s.root.run(async (ctx) => {
    const key = (...parts: string[]) => parts.join("|");
    const actual = [
      ...(await ctx.db.query("grantEntities").collect()).map((r) =>
        key("g", r.clientId, r.entityId, r.userId, r.grantId),
      ),
      ...(await ctx.db.query("pendingAccessEntities").collect()).map((r) =>
        key("p", r.clientId, r.entityId, r.inviteId, r.accessId),
      ),
    ];
    const expected: string[] = [];
    for (const g of await ctx.db.query("grants").collect()) {
      for (const e of new Set(g.dimensions.map((d) => d.entityId))) {
        expected.push(key("g", g.clientId, e, g.userId, g._id));
      }
    }
    for (const p of await ctx.db.query("pendingAppAccess").collect()) {
      for (const e of new Set(p.grants.flatMap((g) => g.dimensions.map((d) => d.entityId)))) {
        expected.push(key("p", p.clientId, e, p.inviteId, p._id));
      }
    }
    return { actual: actual.sort(), expected: expected.sort() };
  });
  expect(actual).toEqual(expected);
  return actual.length;
}

const seller = (unidade: Id<"entities">, ...setores: Id<"entities">[]) => ({
  profile: "vendedor",
  dimensions: [
    { dimension: "unidade", entityId: unidade },
    ...setores.map((entityId) => ({ dimension: "setor", entityId })),
  ],
});

describe("índice de acesso por entidade", () => {
  test("grant: conceder, trocar, suspender, revogar", async () => {
    const s = await createScopeTest();
    const userId = await s.user();
    const base = await expectInSync(s);
    const grantId = await s.root.mutation(internal.grants.grant, {
      actor: system,
      clientId: s.clientId,
      userId,
      ...seller(s.lojaA, s.setorA, s.setorA2),
    });
    expect(await expectInSync(s)).toBe(base + 3);

    await s.root.mutation(internal.suspension.suspend, {
      actor: system,
      clientId: s.clientId,
      userId,
    });
    expect(await expectInSync(s)).toBe(base + 3);

    await s.root.mutation(internal.grants.revoke, { actor: system, grantId });
    expect(await expectInSync(s)).toBe(base);

    const set = (grants: ReturnType<typeof seller>[]) =>
      s.root.mutation(internal.grants.setForUserClient, {
        actor: system,
        clientId: s.clientId,
        userId,
        grants,
      });
    await set([seller(s.lojaA, s.setorA)]);
    expect(await expectInSync(s)).toBe(base + 2);
    await set([seller(s.lojaB, s.setorB)]);
    expect(await expectInSync(s)).toBe(base + 2);
    await set([]);
    expect(await expectInSync(s)).toBe(base);
  });

  test("convite: guardar, trocar, esvaziar, revogar e aceitar", async () => {
    const s = await createScopeTest();
    const base = await expectInSync(s);
    const inviteId = await s.invite("ana@exemplo.com", [seller(s.lojaA, s.setorA)]);
    expect(await expectInSync(s)).toBe(base + 2);
    await s.setInvite(inviteId, [seller(s.lojaB, s.setorB)]);
    expect(await expectInSync(s)).toBe(base + 2);
    await s.setInvite(inviteId, []);
    expect(await expectInSync(s)).toBe(base);

    await s.setInvite(inviteId, [seller(s.lojaA, s.setorA)]);
    await s.root.mutation(internal.tenantInvites.revoke, { actor: system, inviteId });
    expect(await expectInSync(s)).toBe(base);

    const other = await s.invite("beto@exemplo.com", [seller(s.lojaA, s.setorA)]);
    const userId = await s.user();
    const { acceptTenantInvite } = await import("../tenantInvites");
    await s.root.run(async (ctx) => {
      const invite = (await ctx.db.get("tenantInvites", other))!;
      await acceptTenantInvite(ctx, invite, userId, system);
    });
    // Saiu do convite, entrou como grant.
    expect(await expectInSync(s)).toBe(base + 2);
    expect(
      await s.root.run(
        async (ctx) => (await ctx.db.query("pendingAccessEntities").collect()).length,
      ),
    ).toBe(0);
  });

  test("lote: adicionar e revogar várias pessoas, usuário e convidado", async () => {
    const s = await createScopeTest();
    const users = [await s.user(), await s.user()];
    for (const userId of users) await s.member(userId);
    const inviteId = await s.invite("ana@exemplo.com", []);
    const base = await expectInSync(s);
    await s.bulkAdd([
      ...users.map((userId) => ({ target: { userId }, ...seller(s.lojaA, s.setorA) })),
      { target: { inviteId }, ...seller(s.lojaA, s.setorA) },
    ]);
    expect(await expectInSync(s)).toBe(base + 6);
    await s.bulkRevokeUsers(users);
    expect(await expectInSync(s)).toBe(base + 2);
  });

  test("conta apagada leva grants e convites do índice", async () => {
    const s = await createScopeTest();
    const base = await expectInSync(s);
    const userId = await s.user();
    await s.grant(userId, seller(s.lojaA, s.setorA));
    const { deleteAccount } = await import("../account/deletion");
    await s.root.run(async (ctx) => await deleteAccount(ctx, userId));
    expect(await expectInSync(s)).toBe(base);
  });

  test("entidade em uso não é removida; fora de uso, sai sem deixar linha", async () => {
    const s = await createScopeTest();
    const userId = await s.user();
    await s.grant(userId, seller(s.lojaA, s.setorA2));
    const remove = () =>
      s.root.mutation(internal.entities.remove, {
        actor: system,
        tenantId: s.tenantId,
        entityId: s.setorA2,
      });
    await expect(remove()).rejects.toThrow(/ENTITY_IN_USE/);
    await s.root.mutation(internal.grants.setForUserClient, {
      actor: system,
      clientId: s.clientId,
      userId,
      grants: [],
    });
    await remove();
    await expectInSync(s);
  });

  test("só `lib/accessStore.ts` escreve em grants e acessos guardados", () => {
    const sources = import.meta.glob("../**/*.ts", {
      query: "?raw",
      import: "default",
      eager: true,
    }) as Record<string, string>;
    const direct = /ctx\.db\s*\.(insert|delete|replace)\(\s*"(grants|pendingAppAccess)"/;
    const viaDeleteAll = /deleteAll\(\s*ctx,\s*"(grants|pendingAppAccess)"/;
    const offenders = Object.entries(sources)
      .filter(([path]) => !path.endsWith(".test.ts") && !path.endsWith("accessStore.ts"))
      .filter(([, code]) => direct.test(code) || viaDeleteAll.test(code))
      .map(([path]) => path);
    expect(Object.keys(sources).length).toBeGreaterThan(50);
    expect(offenders).toEqual([]);
  });
});
