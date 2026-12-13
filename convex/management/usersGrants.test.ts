import { describe, expect, test } from "vitest";
import {
  api,
  auditRows,
  clientToken,
  createMgmtEnv,
  createSecondApp,
  grantTo,
  mkMember,
  mkUser,
  requireAtLeastOne,
} from "../../tests/management/setup";

async function env() {
  const e = await createMgmtEnv();
  const token = await clientToken(e.harness, e.app);
  const call = (method: string, path: string, body?: unknown) =>
    api(e.harness, e.app.slug, token, method, path, body);
  return { ...e, token, call };
}

describe("Management API: GET /grants com suspended", () => {
  test("cada item traz suspended por client (lista e ?userId=)", async () => {
    const { call, harness, app } = await env();
    const a = await mkMember(harness, app.tenantId);
    const b = await mkMember(harness, app.tenantId);
    await grantTo(harness, app.clientDocId, a, "gerente");
    await grantTo(harness, app.clientDocId, b, "operador");
    await harness.root.run((ctx) =>
      ctx.db.insert("oidcUserBlocks", {
        userId: b,
        tenantId: app.tenantId,
        clientId: app.clientDocId,
        reason: "suspended",
        blockedAt: Date.now(),
      }),
    );
    const list = await call("GET", "/grants");
    const byUser = Object.fromEntries(
      list.json.data.map((r: { userId: string; suspended: boolean }) => [r.userId, r.suspended]),
    );
    expect(byUser).toEqual({ [a]: false, [b]: true });
    expect((await call("GET", `/grants?userId=${b}`)).json.data[0].suspended).toBe(true);
  });
});

describe("Management API: PUT /grants/users/:userId", () => {
  test("substitui os grants de uma vez e audita com origem management_api", async () => {
    const { call, harness, app } = await env();
    const userId = await mkMember(harness, app.tenantId);
    await grantTo(harness, app.clientDocId, userId, "gerente");
    const res = await call("PUT", `/grants/users/${userId}`, {
      grants: [{ profile: "operador", permissions: ["relatorios"] }],
    });
    expect(res.status).toBe(200);
    expect(res.json.data.userId).toBe(userId);
    expect(res.json.data.grants).toHaveLength(1);
    expect(res.json.data.grants[0]).toMatchObject({
      profile: "operador",
      permissions: ["relatorios"],
    });
    const listed = await call("GET", `/grants?userId=${userId}`);
    expect(listed.json.data[0].grants.map((g: { profile: string }) => g.profile)).toEqual([
      "operador",
    ]);
    const rows = await auditRows(harness);
    const created = rows.find((r) => r.action === "grant.created" && r.actor.type === "client");
    expect(created?.actor).toEqual({ type: "client", clientId: app.clientDocId });
    expect((created?.details as { origin?: string }).origin).toBe("management_api");
    const revoked = rows.find((r) => r.action === "grant.revoked" && r.actor.type === "client");
    expect((revoked?.details as { origin?: string }).origin).toBe("management_api");
  });

  test("lista vazia remove todo o acesso", async () => {
    const { call, harness, app } = await env();
    const userId = await mkMember(harness, app.tenantId);
    await grantTo(harness, app.clientDocId, userId, "gerente");
    const res = await call("PUT", `/grants/users/${userId}`, { grants: [] });
    expect(res.status).toBe(200);
    expect(res.json.data.grants).toEqual([]);
    expect((await call("GET", `/grants?userId=${userId}`)).json.data).toEqual([]);
  });

  test("validação do accessSchema: perfil desconhecido 400, dimensão faltando 400, exclusivo 409", async () => {
    const { call, harness, app } = await env();
    const userId = await mkMember(harness, app.tenantId);
    const unknown = await call("PUT", `/grants/users/${userId}`, { grants: [{ profile: "x" }] });
    expect(unknown.status).toBe(400);
    const dim = await call("PUT", `/grants/users/${userId}`, { grants: [{ profile: "lojista" }] });
    expect(dim.status).toBe(400);
    expect(dim.json.error).toBe("missing_dimension");
    const excl = await call("PUT", `/grants/users/${userId}`, {
      grants: [{ profile: "gerente" }, { profile: "operador" }],
    });
    expect(excl.status).toBe(409);
    expect(excl.json.error).toBe("exclusive_conflict");
    expect((await call("GET", `/grants?userId=${userId}`)).json.data).toEqual([]);
    const bad = await call("PUT", `/grants/users/${userId}`, { grants: "nope" });
    expect(bad.status).toBe(400);
    expect(bad.json.error).toBe("invalid_request");
    expect((await call("PUT", `/grants/users/${userId}`, {})).status).toBe(400);
  });

  test("409 last_holder ao tirar o último titular de um perfil atLeastOne", async () => {
    const { call, harness, app } = await env();
    await requireAtLeastOne(harness, app.clientDocId, "gerente");
    const only = await mkMember(harness, app.tenantId);
    await grantTo(harness, app.clientDocId, only, "gerente");
    const res = await call("PUT", `/grants/users/${only}`, { grants: [] });
    expect(res.status).toBe(409);
    expect(res.json.error).toBe("last_holder");
    expect((await call("GET", `/grants?userId=${only}`)).json.data).toHaveLength(1);
    const other = await mkMember(harness, app.tenantId);
    await grantTo(harness, app.clientDocId, other, "gerente");
    expect((await call("PUT", `/grants/users/${only}`, { grants: [] })).status).toBe(200);
  });

  test("404: usuário inexistente, id malformado e usuário sem conta no tenant", async () => {
    const { call, harness, app } = await env();
    expect((await call("PUT", "/grants/users/lixo", { grants: [] })).status).toBe(404);
    const outsider = await mkUser(harness);
    expect((await call("PUT", `/grants/users/${outsider}`, { grants: [] })).status).toBe(404);
    const ghost = await mkMember(harness, app.tenantId);
    await harness.root.run((ctx) => ctx.db.delete("users", ghost));
    expect((await call("PUT", `/grants/users/${ghost}`, { grants: [] })).status).toBe(404);
  });

  test("exige grants:write e token; isola por client", async () => {
    const { call, harness, app } = await env();
    const userId = await mkMember(harness, app.tenantId);
    const readOnly = await clientToken(harness, app, "grants:read");
    const denied = await api(harness, app.slug, readOnly, "PUT", `/grants/users/${userId}`, {
      grants: [],
    });
    expect(denied.status).toBe(403);
    expect(denied.json.error).toBe("insufficient_scope");
    const anon = await api(harness, app.slug, null, "PUT", `/grants/users/${userId}`, {
      grants: [],
    });
    expect(anon.status).toBe(401);

    // o app B só mexe nos próprios grants do usuário
    await grantTo(harness, app.clientDocId, userId, "gerente");
    const b = await createSecondApp(harness, app);
    const tokenB = await clientToken(harness, b);
    const put = await api(harness, b.slug, tokenB, "PUT", `/grants/users/${userId}`, {
      grants: [],
    });
    expect(put.status).toBe(200);
    expect((await call("GET", `/grants?userId=${userId}`)).json.data[0].grants).toHaveLength(1);
  });
});
