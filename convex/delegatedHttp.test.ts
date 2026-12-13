import { describe, expect, test } from "vitest";
import { internal } from "./_generated/api";
import { createOidcTest } from "../tests/oidc/setup";
import { tenantIssuer } from "./oidc/config";

const system = { type: "system" as const };
const registerUser = (root: ReturnType<typeof createOidcTest>["root"]) =>
  root.mutation(internal.users.createUser, { method: { name: "emailPassword", profile: {} } });

describe("HTTP API: /t/<slug>/api/user-management", () => {
  test("admin da Empresa Azul lista, convida e atualiza grants só dentro da Empresa Azul", async () => {
    const { root } = createOidcTest();
    const adminAzul = await registerUser(root);
    const userAzul = await registerUser(root);
    const userVerde = await registerUser(root);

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

    const clientDocId = await root.mutation(internal.clients.create, {
      actor: system,
      tenantId,
      name: "InTable",
      publicId: "intable",
      type: "public",
      redirectUris: ["https://intable.inbot.com.br/callback"],
      webOrigins: ["https://intable.inbot.com.br"],
    });

    await root.mutation(internal.accessSchema.set, {
      actor: system,
      clientId: clientDocId,
      profiles: [
        { key: "root", name: "Root", dimensions: [], exclusive: true, managesUsers: true },
        {
          key: "admin",
          name: "Administrador da empresa",
          dimensions: ["empresa"],
          exclusive: false,
          managesUsers: true,
        },
        { key: "operador", name: "Operador", dimensions: ["empresa"], exclusive: false },
      ],
      permissions: [{ key: "dados:read" }, { key: "dados:write" }],
      dimensions: [{ key: "empresa", name: "Empresa", entityType: "empresa" }],
    });

    await root.mutation(internal.grants.grant, {
      actor: system,
      clientId: clientDocId,
      userId: adminAzul,
      profile: "admin",
      permissions: ["dados:read"],
      dimensions: [{ dimension: "empresa", entityId: empAzul }],
    });
    await root.mutation(internal.grants.grant, {
      actor: system,
      clientId: clientDocId,
      userId: userAzul,
      profile: "operador",
      dimensions: [{ dimension: "empresa", entityId: empAzul }],
    });
    await root.mutation(internal.grants.grant, {
      actor: system,
      clientId: clientDocId,
      userId: userVerde,
      profile: "operador",
      dimensions: [{ dimension: "empresa", entityId: empVerde }],
    });

    const { token } = await root.action(internal.keyring.actions.sign, {
      issuer: tenantIssuer("inbot"),
      audience: "intable",
      subject: adminAzul,
      ttlSeconds: 300,
      typ: "at+jwt",
      payload: { gv: 1 },
    });

    const { token: idToken } = await root.action(internal.keyring.actions.sign, {
      issuer: tenantIssuer("inbot"),
      audience: "intable",
      subject: adminAzul,
      ttlSeconds: 300,
      payload: { gv: 1 },
    });

    const call = async (method: string, path: string, body?: unknown) => {
      const res = await root.fetch(`/t/inbot/api/user-management${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          Origin: "https://intable.inbot.com.br",
          ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      return { status: res.status, headers: res.headers, json: await res.json() };
    };

    const listRes = await call("GET", "/users");
    expect(listRes.status).toBe(200);
    expect(listRes.headers.get("Access-Control-Allow-Origin")).toBe("https://intable.inbot.com.br");
    const ids = (listRes.json.users as { userId: string }[]).map((u) => u.userId);
    expect(ids).toContain(userAzul);
    expect(ids).not.toContain(userVerde);

    // Grant legado no banco ainda devolve permissions (nunca scopes/modifiers crus) em GET /users
    const legacyUser = await registerUser(root);
    await root.run(async (ctx) => {
      await ctx.db.insert("grants", {
        tenantId,
        clientId: clientDocId,
        userId: legacyUser,
        profile: "operador",
        scopes: ["dados:read"],
        modifiers: [],
        dimensions: [{ dimension: "empresa", entityId: empAzul }],
      });
    });
    const legacyList = await call("GET", "/users");
    const legacyRow = (
      legacyList.json.users as {
        userId: string;
        grants: { permissions?: string[]; scopes?: string[]; modifiers?: string[] }[];
      }[]
    ).find((u) => u.userId === legacyUser);
    expect(legacyRow?.grants[0]?.permissions).toEqual(["dados:read"]);
    expect(legacyRow?.grants[0]).not.toHaveProperty("scopes");
    expect(legacyRow?.grants[0]).not.toHaveProperty("modifiers");

    const entitiesRes = await call("GET", "/entities");
    expect(entitiesRes.status).toBe(200);
    expect((entitiesRes.json.entities as { _id: string }[]).map((e) => e._id)).toEqual([empAzul]);

    // Tentar dar Root via HTTP retorna 403
    const forbiddenRoot = await call("PUT", `/users/${userAzul}/grants`, {
      grants: [{ profile: "root" }],
    });
    expect(forbiddenRoot.status).toBe(403);

    // Permissão fora das que o gestor possui retorna 403
    const forbiddenPerm = await call("PUT", `/users/${userAzul}/grants`, {
      grants: [
        {
          profile: "operador",
          permissions: ["dados:write"],
          dimensions: [{ dimension: "empresa", entityId: empAzul }],
        },
      ],
    });
    expect(forbiddenPerm.status).toBe(403);

    // Subconjunto das permissões do gestor via HTTP -> 200 e grava permissions
    const allowedPerm = await call("PUT", `/users/${userAzul}/grants`, {
      grants: [
        {
          profile: "operador",
          permissions: ["dados:read"],
          dimensions: [{ dimension: "empresa", entityId: empAzul }],
        },
      ],
    });
    expect(allowedPerm.status).toBe(200);
    const updatedGrants = await root.query(internal.grants.listForUserClient, {
      userId: userAzul,
      clientId: clientDocId,
    });
    expect(updatedGrants[0]?.permissions).toEqual(["dados:read"]);

    // Convidar novo usuário dentro da Empresa Azul -> 201
    const inviteRes = await call("POST", "/users/invite", {
      email: "novo@azul.com",
      name: "Novo Azul",
      grants: [{ profile: "operador", dimensions: [{ dimension: "empresa", entityId: empAzul }] }],
    });
    expect(inviteRes.status).toBe(201);
    expect(inviteRes.json.kind).toBe("invited");

    // Preflight CORS deve incluir PUT
    const preflight = await root.fetch(`/t/inbot/api/user-management/users/${userAzul}/grants`, {
      method: "OPTIONS",
      headers: { Origin: "https://intable.inbot.com.br" },
    });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get("Access-Control-Allow-Methods")).toContain("PUT");

    // ID malformado deve retornar 400 (não 500)
    const badId = await call("PUT", "/users/not-a-valid-convex-id/grants", {
      grants: [{ profile: "operador", dimensions: [{ dimension: "empresa", entityId: empAzul }] }],
    });
    expect(badId.status).toBe(400);

    // id_token (sem typ: "at+jwt") deve ser recusado com 401
    const idTokenRes = await root.fetch("/t/inbot/api/user-management/users", {
      method: "GET",
      headers: { Authorization: `Bearer ${idToken}` },
    });
    expect(idTokenRes.status).toBe(401);
  });
});
