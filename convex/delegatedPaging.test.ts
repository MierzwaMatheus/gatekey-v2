// Paginação da API de gestão delegada: opcional, e quem chama sem parâmetros segue recebendo tudo.
import { expect, test } from "vitest";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { createScopeTest } from "../tests/access/scope";
import { insertGrant } from "./lib/accessStore";
import { tenantIssuer } from "./oidc/config";

test("GET /users e /invites: tudo sem parâmetros; com limit, páginas com nextCursor", async () => {
  const s = await createScopeTest();
  await s.backfill();
  const dimensions = [{ dimension: "unidade", entityId: s.lojaA }];
  // Mais que uma página interna (200).
  await s.root.run(async (ctx) => {
    for (let i = 0; i < 230; i++) {
      const userId = await ctx.db.insert("users", { createdAt: 0 });
      await insertGrant(ctx, {
        tenantId: s.tenantId,
        clientId: s.clientId,
        userId,
        profile: "caixa",
        permissions: [],
        dimensions,
      });
    }
  });
  for (const n of ["c", "a", "b"])
    await s.invite(`${n}@exemplo.com`, [{ profile: "caixa", dimensions }]);

  const { token } = await s.root.action(internal.keyring.actions.sign, {
    issuer: tenantIssuer("varejo"),
    audience: "vendas",
    subject: s.managerA,
    ttlSeconds: 300,
    typ: "at+jwt",
    payload: { gv: 1 },
  });
  const get = async (path: string) => {
    const res = await s.root.fetch(`/t/varejo/api/user-management${path}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    return { status: res.status, body: await res.json() };
  };
  type User = { userId: Id<"users"> };
  const ids = (body: { users: User[] }) => body.users.map((u) => u.userId);

  const all = await get("/users");
  expect(all.status).toBe(200);
  expect(new Set(ids(all.body)).size).toBe(231);
  expect(all.body.nextCursor).toBeNull();

  const paged: Id<"users">[] = [];
  let cursor: string | null = null;
  do {
    const qs: string = `?limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
    const page = await get(`/users${qs}`);
    expect(page.body.users.length).toBeLessThanOrEqual(100);
    paged.push(...ids(page.body));
    cursor = page.body.nextCursor;
  } while (cursor);
  expect(paged.sort()).toEqual(ids(all.body).sort());

  const invites = await get("/invites");
  expect(invites.body.invites.map((i: { email: string }) => i.email)).toEqual([
    "a@exemplo.com",
    "b@exemplo.com",
    "c@exemplo.com",
  ]);
  const first = await get("/invites?limit=2");
  expect(first.body.invites).toHaveLength(2);
  expect(first.body.nextCursor).not.toBeNull();

  expect((await get("/users?limit=0")).status).toBe(400);
  expect((await get("/users?limit=abc")).status).toBe(400);
  expect(await get("/users?cursor=xyz")).toMatchObject({
    status: 400,
    body: { error: "invalid_cursor" },
  });
});
