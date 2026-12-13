import { describe, expect, test } from "vitest";
import { api, auditRows, clientToken, createMgmtEnv } from "../../tests/management/setup";

async function env() {
  const e = await createMgmtEnv();
  const token = await clientToken(e.harness, e.app);
  const call = (method: string, path: string, body?: unknown) =>
    api(e.harness, e.app.slug, token, method, path, body);
  return { ...e, token, call };
}

describe("Management API: entidades", () => {
  test("GET /entity-types lista os tipos do tenant", async () => {
    const { call } = await env();
    const res = await call("GET", "/entity-types");
    expect(res.status).toBe(200);
    expect(res.json.data.map((t: { key: string }) => t.key).sort()).toEqual(["loja", "regional"]);
  });

  test("POST cria (201), GET busca, e grava no audit log com ator client", async () => {
    const { call, harness, app } = await env();
    const created = await call("POST", "/entities", {
      type: "regional",
      name: "Sul",
      externalId: "R-SUL",
    });
    expect(created.status).toBe(201);
    expect(created.json.data).toMatchObject({
      type: "regional",
      name: "Sul",
      externalId: "R-SUL",
      parentId: null,
    });
    const id = created.json.data.id;
    const got = await call("GET", `/entities/${id}`);
    expect(got.status).toBe(200);
    expect(got.json.data.name).toBe("Sul");

    const row = (await auditRows(harness)).find((a) => a.action === "entity.created");
    expect(row?.actor).toEqual({ type: "client", clientId: app.clientDocId });
  });

  test("pai e filtro por tipo; lista pagina por cursor", async () => {
    const { call } = await env();
    const sul = (await call("POST", "/entities", { type: "regional", name: "Sul" })).json.data;
    for (const n of ["L1", "L2", "L3"]) {
      await call("POST", "/entities", { type: "loja", name: n, parentId: sul.id });
    }
    const lojas = await call("GET", "/entities?type=loja&limit=2");
    expect(lojas.json.data).toHaveLength(2);
    expect(lojas.json.nextCursor).toBeTruthy();
    expect(lojas.json.data[0].parentId).toBe(sul.id);
    const rest = await call(
      "GET",
      `/entities?type=loja&limit=2&cursor=${encodeURIComponent(lojas.json.nextCursor)}`,
    );
    expect(rest.json.data).toHaveLength(1);
    expect(rest.json.nextCursor).toBeNull();
    const all = await call("GET", "/entities");
    expect(all.json.data).toHaveLength(4);
  });

  test("limit e cursor inválidos: 400 invalid_request", async () => {
    const { call } = await env();
    expect((await call("GET", "/entities?limit=0")).json.error).toBe("invalid_request");
    expect((await call("GET", "/entities?limit=1000")).status).toBe(400);
    expect((await call("GET", "/entities?cursor=lixo")).status).toBe(400);
  });

  test("PATCH edita nome, pai e externalId (null limpa)", async () => {
    const { call } = await env();
    const sul = (await call("POST", "/entities", { type: "regional", name: "Sul" })).json.data;
    const loja = (
      await call("POST", "/entities", {
        type: "loja",
        name: "L1",
        externalId: "x",
        parentId: sul.id,
      })
    ).json.data;
    const res = await call("PATCH", `/entities/${loja.id}`, {
      name: "Loja Um",
      parentId: null,
      externalId: null,
    });
    expect(res.status).toBe(200);
    expect(res.json.data).toMatchObject({ name: "Loja Um", parentId: null, externalId: null });
  });

  test("DELETE apaga; recusa com filhos (409) e some do GET (404)", async () => {
    const { call } = await env();
    const sul = (await call("POST", "/entities", { type: "regional", name: "Sul" })).json.data;
    const loja = (await call("POST", "/entities", { type: "loja", name: "L", parentId: sul.id }))
      .json.data;
    const blocked = await call("DELETE", `/entities/${sul.id}`);
    expect(blocked.status).toBe(409);
    expect(blocked.json.error).toBe("entity_has_children");
    expect((await call("DELETE", `/entities/${loja.id}`)).json.data).toEqual({
      id: loja.id,
      deleted: true,
    });
    expect((await call("GET", `/entities/${loja.id}`)).status).toBe(404);
    expect((await call("DELETE", `/entities/${sul.id}`)).status).toBe(200);
  });

  test("erros: tipo desconhecido 400, externalId repetido 409, corpo ruim 400, id inexistente 404", async () => {
    const { call } = await env();
    const unknown = await call("POST", "/entities", { type: "fantasma", name: "x" });
    expect(unknown.status).toBe(400);
    expect(unknown.json.error).toBe("unknown_entity_type");
    await call("POST", "/entities", { type: "loja", name: "A", externalId: "dup" });
    const dup = await call("POST", "/entities", { type: "loja", name: "B", externalId: "dup" });
    expect(dup.status).toBe(409);
    expect(dup.json).toEqual({ error: "external_id_taken", message: expect.any(String) });
    const sameName = await call("POST", "/entities", { type: "loja", name: "a" });
    expect(sameName.status).toBe(409);
    expect(sameName.json.error).toBe("entity_name_taken");
    expect((await call("POST", "/entities", { type: "loja" })).json.error).toBe("invalid_request");
    expect((await call("POST", "/entities", { type: 1, name: "x" })).status).toBe(400);
    expect((await call("GET", "/entities/nao-e-um-id")).status).toBe(404);
    expect((await call("PATCH", "/entities/nao-e-um-id", { name: "x" })).status).toBe(404);
    expect(
      (await call("POST", "/entities", { type: "loja", name: "x", parentId: "lixo" })).status,
    ).toBe(400);
  });

  test("entidade de outro tenant é invisível (404)", async () => {
    const { call, harness } = await env();
    const { createTenantAndClient } = await import("../../tests/oidc/setup");
    const other = await createTenantAndClient(harness, {
      slug: "outro",
      type: "confidential",
      secret: "mgmt-secret-mgmt-secret-1234",
      signupMode: "invite",
      redirectUris: ["https://x.outro.app/cb"],
      managementScopes: ["entities:read", "entities:write"],
    });
    const { internal } = await import("../_generated/api");
    await harness.root.mutation(internal.entities.createType, {
      actor: { type: "system" },
      tenantId: other.tenantId,
      key: "loja",
      name: "loja",
    });
    const foreign = await harness.root.mutation(internal.entities.create, {
      actor: { type: "system" },
      tenantId: other.tenantId,
      type: "loja",
      name: "De fora",
    });
    expect((await call("GET", `/entities/${foreign}`)).status).toBe(404);
    expect((await call("PATCH", `/entities/${foreign}`, { name: "hack" })).status).toBe(404);
    expect((await call("DELETE", `/entities/${foreign}`)).status).toBe(404);
    expect(
      (await call("POST", "/entities", { type: "loja", name: "x", parentId: foreign })).status,
    ).toBe(400);
    const list = await call("GET", "/entities");
    expect(list.json.data).toHaveLength(0);
  });
});
