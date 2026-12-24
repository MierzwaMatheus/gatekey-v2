// Listas do gestor delegado: completas em qualquer tamanho, por entidade, sem afrouxar o escopo.
import { describe, expect, test } from "vitest";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { createScopeTest, type ScopeTest } from "../tests/access/scope";
import { insertGrant } from "./lib/accessStore";
import {
  listScopedEntities,
  listScopedInvites,
  listScopedUsers,
  scopedInvitesPage,
  scopedUsersPage,
  setScopedInviteAccess,
  setScopedUserAccess,
} from "./delegatedUsers";
import type { ListingLimits } from "./delegatedListing";

const at = (unidade: Id<"entities">) => ({
  profile: "caixa",
  dimensions: [{ dimension: "unidade", entityId: unidade }],
});
const seller = (unidade: Id<"entities">, ...setores: Id<"entities">[]) => ({
  profile: "vendedor",
  dimensions: [
    { dimension: "unidade", entityId: unidade },
    ...setores.map((entityId) => ({ dimension: "setor", entityId })),
  ],
});

/** `n` pessoas com acesso à unidade, gravadas direto (rápido). */
const seed = (s: ScopeTest, unidade: Id<"entities">, n: number) =>
  s.root.run(async (ctx) => {
    const ids: Id<"users">[] = [];
    for (let i = 0; i < n; i++) {
      const userId = await ctx.db.insert("users", { createdAt: 0 });
      await insertGrant(ctx, {
        tenantId: s.tenantId,
        clientId: s.clientId,
        userId,
        permissions: [],
        ...at(unidade),
      });
      ids.push(userId);
    }
    return ids;
  });

const users = async (s: ScopeTest, actor = s.managerA, limits?: Partial<ListingLimits>) =>
  (await s.root.run(async (ctx) => await listScopedUsers(ctx, actor, s.clientId, limits))).map(
    (u) => u.userId,
  );

const allPages = async (
  s: ScopeTest,
  actor: Id<"users">,
  limit: number,
  limits?: Partial<ListingLimits>,
) => {
  const out: Id<"users">[] = [];
  let cursor: string | null = null;
  let pages = 0;
  do {
    const page: Awaited<ReturnType<typeof scopedUsersPage>> = await s.root.run(
      async (ctx) => await scopedUsersPage(ctx, actor, s.clientId, { cursor, limit }, limits),
    );
    expect(page.users.length).toBeLessThanOrEqual(limit);
    out.push(...page.users.map((u) => u.userId));
    cursor = page.nextCursor;
    pages++;
  } while (cursor !== null && pages < 500);
  return { out, pages };
};

describe("usuários do gestor", () => {
  test("mais de 5.000 acessos de outra unidade na frente: a lista vem completa", async () => {
    const s = await createScopeTest();
    await s.backfill();
    await seed(s, s.lojaB, 5001);
    const mine = await seed(s, s.lojaA, 30);
    expect((await users(s)).sort()).toEqual([s.managerA, ...mine].sort());
  }, 60_000);

  test("páginas pequenas e leitura apertada: ninguém falta nem repete", async () => {
    const s = await createScopeTest();
    await s.backfill();
    await seed(s, s.lojaB, 20);
    const mine = await seed(s, s.lojaA, 23);
    // Uma pessoa com vários setores aparece uma vez só.
    const multi = await s.user();
    await s.grant(multi, seller(s.lojaA, s.setorA, s.setorA2));
    await s.grant(multi, at(s.lojaA));
    const expected = [s.managerA, multi, ...mine].sort();
    for (const limits of [undefined, { indexRows: 1 }, { indexRows: 7 }]) {
      const { out, pages } = await allPages(s, s.managerA, 5, limits);
      expect(out).toEqual(expected); // em ordem, sem repetição
      expect(pages).toBeGreaterThan(4);
      expect((await users(s, s.managerA, limits)).sort()).toEqual(expected);
    }
  });

  test("sem preenchimento, a leitura do app inteiro dá o mesmo resultado", async () => {
    const s = await createScopeTest();
    await seed(s, s.lojaB, 20);
    const mine = await seed(s, s.lojaA, 9);
    const multi = await s.user();
    await s.grant(multi, seller(s.lojaA, s.setorA));
    await s.grant(multi, seller(s.lojaA, s.setorA2));
    await s.grant(multi, seller(s.lojaB, s.setorB));
    await s.forgetIndex();
    const expected = [s.managerA, multi, ...mine].sort();
    expect((await users(s)).sort()).toEqual(expected);
    for (const scanRows of [1, 2, 7]) {
      expect((await allPages(s, s.managerA, 3, { scanRows })).out).toEqual(expected);
    }
    // Preenchimento parado no meio: ainda completo.
    await s.root.mutation(internal.lookupBackfill.step, { kind: "grants", batchSize: 25 });
    expect((await users(s)).sort()).toEqual(expected);
    // Concluído: o índice responde igual.
    await s.backfill();
    expect((await users(s)).sort()).toEqual(expected);
    expect((await allPages(s, s.managerA, 3)).out).toEqual(expected);
  });

  test("hierarquia: filhas entram, mudar de pai vale na hora, e árvore grande cai na leitura antiga", async () => {
    const s = await createScopeTest();
    await s.backfill();
    const filial = await s.entity("loja", "Filial", s.lojaA);
    const neta = await s.entity("loja", "Quiosque", filial);
    const [ana] = await seed(s, neta, 1);
    await seed(s, s.lojaB, 3);
    const expected = [s.managerA, ana!].sort();
    expect((await users(s)).sort()).toEqual(expected);
    expect((await users(s, s.managerA, { treeSize: 2 })).sort()).toEqual(expected);

    await s.root.mutation(internal.entities.update, {
      actor: { type: "system" },
      tenantId: s.tenantId,
      entityId: filial,
      parentId: s.lojaB,
    });
    expect(await users(s)).toEqual([s.managerA]);
  });

  test("gestor de várias unidades vê todas; quem gerencia o app vê todo mundo", async () => {
    const s = await createScopeTest();
    await s.backfill();
    const a = await seed(s, s.lojaA, 4);
    const b = await seed(s, s.lojaB, 4);
    const lojaC = await s.entity("loja", "Loja C");
    const c = await seed(s, lojaC, 4);
    const both = await s.user();
    for (const loja of [s.lojaA, s.lojaB]) await s.grant(both, { ...at(loja), profile: "gerente" });
    expect((await users(s, both)).sort()).toEqual([s.managerA, both, ...a, ...b].sort());

    const dono = await s.user();
    await s.grant(dono, { profile: "dono" });
    const all = [s.managerA, both, dono, ...a, ...b, ...c].sort();
    expect((await users(s, dono)).sort()).toEqual(all);
    expect((await allPages(s, dono, 5, { scanRows: 4 })).out).toEqual(all);
  });

  test("de quem tem acesso nas duas unidades, o gestor vê só o acesso da dele", async () => {
    const s = await createScopeTest();
    await s.backfill();
    const ana = await s.user();
    await s.grant(ana, at(s.lojaA));
    await s.grant(ana, at(s.lojaB));
    const rows = await s.root.run(
      async (ctx) => await listScopedUsers(ctx, s.managerA, s.clientId),
    );
    const row = rows.find((r) => r.userId === ana)!;
    expect(row.grants.map((g) => g.dimensions[0]!.entityId)).toEqual([s.lojaA]);
  });

  test("cursor inválido é recusado, e quem não gerencia não lista", async () => {
    const s = await createScopeTest();
    const page = (actor: Id<"users">, cursor: string | null) =>
      s.root.run(async (ctx) => scopedUsersPage(ctx, actor, s.clientId, { cursor, limit: 5 }));
    await expect(page(s.managerA, "xyz")).rejects.toThrow(/INVALID_CURSOR/);
    await expect(page(await s.user(), null)).rejects.toThrow(/FORBIDDEN/);
  });
});

describe("gestor da unidade A não alcança a B", () => {
  test.each([true, false])("índice preenchido: %s", async (filled) => {
    const s = await createScopeTest();
    const [bob] = await seed(s, s.lojaB, 1);
    const inviteB = await s.invite("bia@exemplo.com", [at(s.lojaB)]);
    if (filled) await s.backfill();
    else await s.forgetIndex();

    expect(await users(s)).toEqual([s.managerA]);
    const invites = await s.root.run(
      async (ctx) => await listScopedInvites(ctx, s.managerA, s.clientId),
    );
    expect(invites).toEqual([]);
    const entities = await s.root.run(
      async (ctx) => await listScopedEntities(ctx, s.managerA, s.clientId),
    );
    expect(entities.map((e) => e._id)).not.toContain(s.lojaB);
    expect(entities.map((e) => e._id)).not.toContain(s.setorB);

    const change = (userId: Id<"users">, loja: Id<"entities">) =>
      s.root.run(async (ctx) =>
        setScopedUserAccess(ctx, {
          actorUserId: s.managerA,
          clientId: s.clientId,
          userId,
          grants: [at(loja)],
        }),
      );
    await expect(change(bob!, s.lojaA)).rejects.toThrow(/FORBIDDEN/);
    await expect(change(bob!, s.lojaB)).rejects.toThrow(/FORBIDDEN/);
    await expect(
      s.root.run(async (ctx) =>
        setScopedInviteAccess(ctx, {
          actorUserId: s.managerA,
          inviteId: inviteB,
          clientId: s.clientId,
          grants: [at(s.lojaB)],
        }),
      ),
    ).rejects.toThrow(/FORBIDDEN/);
  });

  test("linha a mais no índice não mostra ninguém fora do escopo", async () => {
    const s = await createScopeTest();
    await s.backfill();
    const [bob] = await seed(s, s.lojaB, 1);
    await s.root.run(async (ctx) => {
      const g = (await ctx.db
        .query("grants")
        .withIndex("by_user", (q) => q.eq("userId", bob!))
        .first())!;
      await ctx.db.insert("grantEntities", {
        clientId: s.clientId,
        entityId: s.lojaA,
        userId: bob!,
        grantId: g._id,
      });
    });
    expect(await users(s)).toEqual([s.managerA]);
  });
});

describe("convites do gestor", () => {
  test("mais de 1.000 convites de outra unidade: os da dele vêm todos, com ou sem índice", async () => {
    const s = await createScopeTest();
    await s.root.run(async (ctx) => {
      for (let i = 0; i < 1001; i++) {
        const inviteId = await ctx.db.insert("tenantInvites", {
          tenantId: s.tenantId,
          email: `b${i}@exemplo.com`,
          tokenHash: `b${i}`,
          status: "pending",
          expiresAt: Date.now() + 1e9,
        });
        // Acesso antigo, de antes do índice.
        await ctx.db.insert("pendingAppAccess", {
          tenantId: s.tenantId,
          clientId: s.clientId,
          inviteId,
          grants: [{ permissions: [], ...at(s.lojaB) }],
        });
      }
    });
    const emails = ["ana@exemplo.com", "caio@exemplo.com", "duda@exemplo.com"];
    for (const e of emails) await s.invite(e, [seller(s.lojaA, s.setorA)]);
    const vencido = await s.invite("velho@exemplo.com", [at(s.lojaA)]);
    await s.root.run(async (ctx) => {
      await ctx.db.patch("tenantInvites", vencido, { expiresAt: 1 });
    });
    await s.forgetIndex();

    const list = async () =>
      (await s.root.run(async (ctx) => await listScopedInvites(ctx, s.managerA, s.clientId))).map(
        (i) => i.email,
      );
    const paged = async () => {
      const out: string[] = [];
      let cursor: string | null = null;
      do {
        const page: Awaited<ReturnType<typeof scopedInvitesPage>> = await s.root.run(async (ctx) =>
          scopedInvitesPage(ctx, s.managerA, s.clientId, { cursor, limit: 2 }),
        );
        out.push(...page.invites.map((i) => i.email));
        cursor = page.nextCursor;
      } while (cursor !== null);
      return out.sort();
    };
    expect(await list()).toEqual(emails);
    expect(await paged()).toEqual(emails);
    await s.backfill();
    expect(await list()).toEqual(emails);
    expect(await paged()).toEqual(emails);
  }, 60_000);
});

describe("entidades do gestor", () => {
  test("com e sem limite de árvore, só as da unidade dele e as filhas", async () => {
    const s = await createScopeTest();
    const list = async (limits?: Partial<ListingLimits>) =>
      (
        await s.root.run(
          async (ctx) => await listScopedEntities(ctx, s.managerA, s.clientId, limits),
        )
      ).map((e) => e._id);
    expect(await list()).toEqual([s.lojaA, s.setorA, s.setorA2]);
    expect(await list({ treeSize: 1 })).toEqual([s.lojaA, s.setorA, s.setorA2]);
  });
});
