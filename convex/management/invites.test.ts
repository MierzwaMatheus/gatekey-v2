import { describe, expect, test } from "vitest";
import {
  api,
  auditRows,
  clientToken,
  createMgmtEnv,
  createSecondApp,
} from "../../tests/management/setup";

async function env() {
  const e = await createMgmtEnv();
  const token = await clientToken(e.harness, e.app);
  const call = (method: string, path: string, body?: unknown) =>
    api(e.harness, e.app.slug, token, method, path, body);
  return { ...e, token, call };
}

describe("Management API: convites", () => {
  test("POST cria convite do próprio client, sem expor o token, e audita com ator client", async () => {
    const { call, harness, app } = await env();
    const res = await call("POST", "/invites", {
      email: "Nova@Pessoa.com",
      profile: "gerente",
      scopes: ["relatorios"],
    });
    expect(res.status).toBe(201);
    expect(res.json.data).toMatchObject({
      email: "nova@pessoa.com",
      profile: "gerente",
      scopes: ["relatorios"],
      status: "pending",
    });
    expect(typeof res.json.data.emailSent).toBe("boolean");
    expect(JSON.stringify(res.json)).not.toMatch(/token/i);

    const invite = await harness.root.run((ctx) => ctx.db.query("invites").unique());
    expect(invite?.clientId).toBe(app.clientDocId);
    const row = (await auditRows(harness)).find((a) => a.action === "invite.created");
    expect(row?.actor).toEqual({ type: "client", clientId: app.clientDocId });
  });

  test("convite com dimensão usa entidade do tenant", async () => {
    const { call } = await env();
    const loja = (await call("POST", "/entities", { type: "loja", name: "L1" })).json.data;
    const ok = await call("POST", "/invites", {
      email: "a@b.com",
      profile: "lojista",
      dimensions: [{ dimension: "loja", entityId: loja.id }],
    });
    expect(ok.status).toBe(201);
    expect(ok.json.data.dimensions).toEqual([{ dimension: "loja", entityId: loja.id }]);
    const missing = await call("POST", "/invites", { email: "c@d.com", profile: "lojista" });
    expect(missing.status).toBe(400);
    expect(missing.json.error).toBe("missing_dimension");
  });

  test("erros: perfil desconhecido 400, duplicado 409, corpo ruim 400", async () => {
    const { call } = await env();
    const unknown = await call("POST", "/invites", { email: "a@b.com", profile: "fantasma" });
    expect(unknown.status).toBe(400);
    expect(unknown.json.error).toBe("unknown_profile");
    await call("POST", "/invites", { email: "a@b.com", profile: "gerente" });
    const dup = await call("POST", "/invites", { email: "a@b.com", profile: "gerente" });
    expect(dup.status).toBe(409);
    expect(dup.json.error).toBe("duplicate_invite");
    expect((await call("POST", "/invites", { profile: "gerente" })).json.error).toBe(
      "invalid_request",
    );
    expect(
      (await call("POST", "/invites", { email: "x@y.com", profile: "gerente", scopes: "a" }))
        .status,
    ).toBe(400);
  });

  test("GET lista os pendentes com paginação por cursor", async () => {
    const { call } = await env();
    for (const email of ["a@x.com", "b@x.com", "c@x.com"]) {
      await call("POST", "/invites", { email, profile: "gerente" });
    }
    const p1 = await call("GET", "/invites?limit=2");
    expect(p1.status).toBe(200);
    expect(p1.json.data).toHaveLength(2);
    expect(p1.json.nextCursor).toBeTruthy();
    const p2 = await call(
      "GET",
      `/invites?limit=2&cursor=${encodeURIComponent(p1.json.nextCursor)}`,
    );
    expect(p2.json.data).toHaveLength(1);
    expect(p2.json.nextCursor).toBeNull();
  });

  test("DELETE revoga e o convite sai da lista; revogar de novo dá 409", async () => {
    const { call, harness, app } = await env();
    const id = (await call("POST", "/invites", { email: "a@x.com", profile: "gerente" })).json.data
      .id;
    const res = await call("DELETE", `/invites/${id}`);
    expect(res.status).toBe(200);
    expect(res.json.data).toEqual({ id, status: "revoked" });
    expect((await call("GET", "/invites")).json.data).toHaveLength(0);
    expect((await call("DELETE", `/invites/${id}`)).status).toBe(409);
    const row = (await auditRows(harness)).find((a) => a.action === "invite.revoked");
    expect(row?.actor).toEqual({ type: "client", clientId: app.clientDocId });
  });

  test("isolamento: um app não vê nem revoga convites de outro app do mesmo tenant", async () => {
    const { call, harness, app } = await env();
    const b = await createSecondApp(harness, app);
    const tokenB = await clientToken(harness, b);
    const callB = (method: string, path: string, body?: unknown) =>
      api(harness, b.slug, tokenB, method, path, body);

    const inviteA = (await call("POST", "/invites", { email: "a@x.com", profile: "gerente" })).json
      .data.id;
    await callB("POST", "/invites", { email: "b@x.com", profile: "operador" });

    expect(
      (await call("GET", "/invites")).json.data.map((i: { email: string }) => i.email),
    ).toEqual(["a@x.com"]);
    expect(
      (await callB("GET", "/invites")).json.data.map((i: { email: string }) => i.email),
    ).toEqual(["b@x.com"]);
    const hijack = await callB("DELETE", `/invites/${inviteA}`);
    expect(hijack.status).toBe(404);
    expect((await call("GET", "/invites")).json.data).toHaveLength(1);
  });
});
