import { describe, expect, test } from "vitest";
import {
  api,
  auditRows,
  clientToken,
  createMgmtEnv,
  createSecondApp,
  grantTo,
  mkUser,
} from "../../tests/management/setup";

async function env() {
  const e = await createMgmtEnv();
  const token = await clientToken(e.harness, e.app);
  const call = (method: string, path: string, body?: unknown) =>
    api(e.harness, e.app.slug, token, method, path, body);
  return { ...e, token, call };
}

describe("Management API: grants", () => {
  test("POST concede grant no próprio client (201) e audita com ator client", async () => {
    const { call, harness, app } = await env();
    const userId = await mkUser(harness);
    const res = await call("POST", "/grants", {
      userId,
      profile: "gerente",
      permissions: ["relatorios"],
    });
    expect(res.status).toBe(201);
    expect(res.json.data).toMatchObject({
      userId,
      profile: "gerente",
      permissions: ["relatorios"],
    });
    expect(res.json.data).not.toHaveProperty("scopes");
    expect(res.json.data).not.toHaveProperty("modifiers");
    const row = (await auditRows(harness)).find((a) => a.action === "grant.created");
    expect(row?.actor).toEqual({ type: "client", clientId: app.clientDocId });
    expect(row?.clientId).toBe(app.clientDocId);
  });

  test("regras do accessSchema valem: perfil exclusivo 409, duplicado 409, desconhecido 400", async () => {
    const { call, harness } = await env();
    const userId = await mkUser(harness);
    await call("POST", "/grants", { userId, profile: "gerente" });
    const dup = await call("POST", "/grants", { userId, profile: "gerente" });
    expect(dup.status).toBe(409);
    expect(dup.json.error).toBe("duplicate_grant");
    const excl = await call("POST", "/grants", { userId, profile: "operador" });
    expect(excl.status).toBe(409);
    expect(excl.json.error).toBe("exclusive_conflict");
    const unknown = await call("POST", "/grants", { userId, profile: "fantasma" });
    expect(unknown.status).toBe(400);
  });

  test("usuário inexistente ou id malformado: 404; corpo sem userId: 400", async () => {
    const { call, harness } = await env();
    expect((await call("POST", "/grants", { userId: "lixo", profile: "gerente" })).status).toBe(
      404,
    );
    const ghost = await mkUser(harness);
    await harness.root.run((ctx) => ctx.db.delete("users", ghost));
    expect((await call("POST", "/grants", { userId: ghost, profile: "gerente" })).status).toBe(404);
    expect((await call("POST", "/grants", { profile: "gerente" })).json.error).toBe(
      "invalid_request",
    );
  });

  test("GET lista usuários com seus grants e pagina por cursor; ?userId= filtra", async () => {
    const { call, harness, app } = await env();
    const users = [await mkUser(harness), await mkUser(harness), await mkUser(harness)];
    for (const u of users) await grantTo(harness, app.clientDocId, u, "gerente");

    const p1 = await call("GET", "/grants?limit=2");
    expect(p1.status).toBe(200);
    expect(p1.json.data).toHaveLength(2);
    expect(p1.json.data[0].grants[0]).toMatchObject({ profile: "gerente" });
    expect(p1.json.nextCursor).toBeTruthy();
    const p2 = await call(
      "GET",
      `/grants?limit=2&cursor=${encodeURIComponent(p1.json.nextCursor)}`,
    );
    expect(p2.json.data).toHaveLength(1);
    expect(p2.json.nextCursor).toBeNull();

    const one = await call("GET", `/grants?userId=${users[1]}`);
    expect(one.json.data).toHaveLength(1);
    expect(one.json.data[0].userId).toBe(users[1]);
    const none = await call("GET", `/grants?userId=${await mkUser(harness)}`);
    expect(none.json.data).toEqual([]);
    expect((await call("GET", "/grants?userId=lixo")).json.data).toEqual([]);
  });

  test("DELETE revoga o grant", async () => {
    const { call, harness, app } = await env();
    const userId = await mkUser(harness);
    const id = (await call("POST", "/grants", { userId, profile: "gerente" })).json.data.id;
    const res = await call("DELETE", `/grants/${id}`);
    expect(res.status).toBe(200);
    expect(res.json.data).toEqual({ id, deleted: true });
    expect((await call("GET", `/grants?userId=${userId}`)).json.data).toEqual([]);
    expect((await call("DELETE", `/grants/${id}`)).status).toBe(404);
    const row = (await auditRows(harness)).find((a) => a.action === "grant.revoked");
    expect(row?.actor).toEqual({ type: "client", clientId: app.clientDocId });
  });

  test("grant com dimensão: entidade do tenant", async () => {
    const { call, harness } = await env();
    const userId = await mkUser(harness);
    const loja = (await call("POST", "/entities", { type: "loja", name: "L1" })).json.data;
    const res = await call("POST", "/grants", {
      userId,
      profile: "lojista",
      dimensions: [{ dimension: "loja", entityId: loja.id }],
    });
    expect(res.status).toBe(201);
    // a entidade em uso não pode ser apagada
    expect((await call("DELETE", `/entities/${loja.id}`)).json.error).toBe("entity_in_use");
  });

  test("isolamento: um app não lista, concede nem revoga grants de outro app", async () => {
    const { call, harness, app } = await env();
    const b = await createSecondApp(harness, app);
    const tokenB = await clientToken(harness, b);
    const callB = (method: string, path: string, body?: unknown) =>
      api(harness, b.slug, tokenB, method, path, body);
    const userA = await mkUser(harness);
    const userB = await mkUser(harness);
    const grantA = (await call("POST", "/grants", { userId: userA, profile: "gerente" })).json.data
      .id;
    await callB("POST", "/grants", { userId: userB, profile: "operador" });

    expect(
      (await call("GET", "/grants")).json.data.map((r: { userId: string }) => r.userId),
    ).toEqual([userA]);
    expect(
      (await callB("GET", "/grants")).json.data.map((r: { userId: string }) => r.userId),
    ).toEqual([userB]);
    expect((await callB("GET", `/grants?userId=${userA}`)).json.data).toEqual([]);
    expect((await callB("DELETE", `/grants/${grantA}`)).status).toBe(404);
    expect((await call("GET", `/grants?userId=${userA}`)).json.data).toHaveLength(1);
  });
});
