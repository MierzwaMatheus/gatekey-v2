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

describe("Management API: suspender e reativar usuário no client", () => {
  test("suspende com motivo, audita com origem management_api e o GET reflete", async () => {
    const { call, harness, app } = await env();
    const userId = await mkMember(harness, app.tenantId);
    await grantTo(harness, app.clientDocId, userId, "operador");
    const res = await call("POST", `/users/${userId}/suspend`, { reason: "inadimplente" });
    expect(res.status).toBe(200);
    expect(res.json.data).toEqual({ userId, suspended: true });
    expect((await call("GET", `/grants?userId=${userId}`)).json.data[0].suspended).toBe(true);
    const row = (await auditRows(harness)).find((a) => a.action === "user.suspended");
    expect(row?.actor).toEqual({ type: "client", clientId: app.clientDocId });
    expect(row?.details).toMatchObject({ reason: "inadimplente", origin: "management_api" });
  });

  test("suspender sem corpo vale; repetir é idempotente", async () => {
    const { call, harness, app } = await env();
    const userId = await mkMember(harness, app.tenantId);
    await grantTo(harness, app.clientDocId, userId, "operador");
    expect((await call("POST", `/users/${userId}/suspend`)).status).toBe(200);
    expect((await call("POST", `/users/${userId}/suspend`)).status).toBe(200);
  });

  test("reativa e audita; reativar quem não está suspenso é ok", async () => {
    const { call, harness, app } = await env();
    const userId = await mkMember(harness, app.tenantId);
    await grantTo(harness, app.clientDocId, userId, "operador");
    await call("POST", `/users/${userId}/suspend`, {});
    const res = await call("POST", `/users/${userId}/reactivate`);
    expect(res.status).toBe(200);
    expect(res.json.data).toEqual({ userId, suspended: false });
    expect((await call("GET", `/grants?userId=${userId}`)).json.data[0].suspended).toBe(false);
    const row = (await auditRows(harness)).find((a) => a.action === "user.reactivated");
    expect(row?.details).toMatchObject({ origin: "management_api" });
    expect((await call("POST", `/users/${userId}/reactivate`)).status).toBe(200);
  });

  test("409 last_holder ao suspender o último titular ativo de um perfil atLeastOne", async () => {
    const { call, harness, app } = await env();
    await requireAtLeastOne(harness, app.clientDocId, "gerente");
    const only = await mkMember(harness, app.tenantId);
    await grantTo(harness, app.clientDocId, only, "gerente");
    const res = await call("POST", `/users/${only}/suspend`, {});
    expect(res.status).toBe(409);
    expect(res.json.error).toBe("last_holder");
    expect((await call("GET", `/grants?userId=${only}`)).json.data[0].suspended).toBe(false);
  });

  test("quem nunca teve acesso neste client, id ruim e usuário apagado: 404", async () => {
    const { call, harness, app } = await env();
    const never = await mkMember(harness, app.tenantId);
    expect((await call("POST", `/users/${never}/suspend`, {})).status).toBe(404);
    expect((await call("POST", `/users/${never}/reactivate`)).status).toBe(404);
    expect((await call("POST", "/users/lixo/suspend", {})).status).toBe(404);
    const outsider = await mkUser(harness);
    expect((await call("POST", `/users/${outsider}/suspend`, {})).status).toBe(404);
  });

  test("quem teve acesso e ficou sem grant ainda pode ser reativado", async () => {
    const { call, harness, app } = await env();
    const userId = await mkMember(harness, app.tenantId);
    await grantTo(harness, app.clientDocId, userId, "operador");
    await call("POST", `/users/${userId}/suspend`, {});
    await call("PUT", `/grants/users/${userId}`, { grants: [] });
    expect((await call("POST", `/users/${userId}/reactivate`)).status).toBe(200);
  });

  test("exige grants:write e token", async () => {
    const { harness, app } = await env();
    const userId = await mkMember(harness, app.tenantId);
    await grantTo(harness, app.clientDocId, userId, "operador");
    const readOnly = await clientToken(harness, app, "grants:read");
    const denied = await api(harness, app.slug, readOnly, "POST", `/users/${userId}/suspend`, {});
    expect(denied.status).toBe(403);
    expect(denied.json.error).toBe("insufficient_scope");
    const anon = await api(harness, app.slug, null, "POST", `/users/${userId}/reactivate`);
    expect(anon.status).toBe(401);
  });

  test("isolamento: o app B não suspende quem só tem acesso no app A", async () => {
    const { call, harness, app } = await env();
    const userId = await mkMember(harness, app.tenantId);
    await grantTo(harness, app.clientDocId, userId, "operador");
    const b = await createSecondApp(harness, app);
    const tokenB = await clientToken(harness, b);
    const res = await api(harness, b.slug, tokenB, "POST", `/users/${userId}/suspend`, {});
    expect(res.status).toBe(404);
    expect((await call("GET", `/grants?userId=${userId}`)).json.data[0].suspended).toBe(false);
  });
});
