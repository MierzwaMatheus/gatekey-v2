import { describe, expect, test } from "vitest";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { sentEmails } from "../../tests/auth/setup";
import {
  api,
  auditRows,
  clientToken,
  createMgmtEnv,
  createSecondApp,
  grantTo,
  signUpMember,
} from "../../tests/management/setup";

const SYSTEM = { type: "system" as const };

async function env() {
  const e = await createMgmtEnv();
  const token = await clientToken(e.harness, e.app);
  const call = (method: string, path: string, body?: unknown) =>
    api(e.harness, e.app.slug, token, method, path, body);
  const inviteMails = async (to: string) =>
    (await sentEmails(e.harness.root)).filter((m) => m.to.includes(to) && /convite/i.test(m.subject));
  const pendingRows = async () =>
    await e.harness.root.run((ctx) => ctx.db.query("pendingAppAccess").collect());
  const tenantInvites = async () =>
    await e.harness.root.run((ctx) => ctx.db.query("tenantInvites").collect());
  return { ...e, token, call, inviteMails, pendingRows, tenantInvites };
}

describe("Management API: POST /invites", () => {
  test("e-mail novo: cria convite do tenant com acesso pendente só deste client e manda o e-mail", async () => {
    const { call, harness, app, inviteMails, pendingRows, tenantInvites } = await env();
    const res = await call("POST", "/invites", {
      email: "Nova@Pessoa.com",
      profile: "gerente",
      scopes: ["relatorios"],
      name: "Nova",
    });
    expect(res.status).toBe(201);
    expect(res.json.data).toMatchObject({
      status: "pending",
      email: "nova@pessoa.com",
      profile: "gerente",
      emailSent: true,
    });
    expect(typeof res.json.data.expiresAt).toBe("number");
    expect(typeof res.json.data.id).toBe("string");
    expect(JSON.stringify(res.json)).not.toMatch(/token/i);

    const invites = await tenantInvites();
    expect(invites).toHaveLength(1);
    expect(invites[0]).toMatchObject({ email: "nova@pessoa.com", name: "Nova", status: "pending" });
    const rows = await pendingRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ clientId: app.clientDocId, inviteId: res.json.data.id });
    expect(rows[0]!.grants).toEqual([
      { profile: "gerente", scopes: ["relatorios"], modifiers: [], dimensions: [] },
    ]);

    // o e-mail (mock do Resend) leva o link com o token; a API nunca devolve o token
    const mails = await inviteMails("nova@pessoa.com");
    expect(mails).toHaveLength(1);
    expect(mails[0]!.text ?? "").toContain("/convite?token=");

    const audit = await auditRows(harness);
    const created = audit.find((a) => a.action === "tenant_invite.created");
    expect(created?.actor).toEqual({ type: "client", clientId: app.clientDocId });
    expect(created?.details).toMatchObject({ origin: "management_api" });
    const access = audit.find((a) => a.action === "tenant_invite.access_set");
    expect(access?.clientId).toBe(app.clientDocId);
    expect(access?.details).toMatchObject({ origin: "management_api" });
  });

  test("usuário que já tem conta no tenant (e-mail em qualquer caixa): concede direto, sem convite nem e-mail", async () => {
    const { call, harness, app, inviteMails, tenantInvites } = await env();
    const userId = await signUpMember(harness, app.tenantId, "ana@exemplo.com");
    const res = await call("POST", "/invites", { email: "ANA@Exemplo.com", profile: "gerente" });
    expect(res.status).toBe(201);
    expect(res.json.data).toEqual({ status: "granted", userId });
    const grants = await harness.root.query(internal.grants.listForUserClient, {
      userId,
      clientId: app.clientDocId,
    });
    expect(grants.map((g) => g.profile)).toEqual(["gerente"]);
    expect(await tenantInvites()).toHaveLength(0);
    expect(await inviteMails("ana@exemplo.com")).toHaveLength(0);
    const row = (await auditRows(harness)).find(
      (a) => a.action === "grant.created" && a.actor.type === "client",
    );
    expect(row?.details).toMatchObject({ origin: "management_api" });
  });

  test("usuário existente: conflito exclusivo 409, duplicado 409, perfil desconhecido 400", async () => {
    const { call, harness, app } = await env();
    const userId = await signUpMember(harness, app.tenantId, "ana@exemplo.com");
    await grantTo(harness, app.clientDocId, userId, "gerente");
    const excl = await call("POST", "/invites", { email: "ana@exemplo.com", profile: "operador" });
    expect(excl.status).toBe(409);
    expect(excl.json.error).toBe("exclusive_conflict");
    const dup = await call("POST", "/invites", { email: "ana@exemplo.com", profile: "gerente" });
    expect(dup.status).toBe(409);
    expect(dup.json.error).toBe("duplicate_grant");
    const unknown = await call("POST", "/invites", { email: "ana@exemplo.com", profile: "x" });
    expect(unknown.status).toBe(400);
  });

  test("validação antes de enviar: perfil/dimensão inválidos não criam convite nem mandam e-mail", async () => {
    const { call, inviteMails, tenantInvites } = await env();
    const unknown = await call("POST", "/invites", { email: "a@b.com", profile: "fantasma" });
    expect(unknown.status).toBe(400);
    expect(unknown.json.error).toBe("unknown_profile");
    const dim = await call("POST", "/invites", { email: "a@b.com", profile: "lojista" });
    expect(dim.status).toBe(400);
    expect(dim.json.error).toBe("missing_dimension");
    expect(await tenantInvites()).toHaveLength(0);
    expect(await inviteMails("a@b.com")).toHaveLength(0);
  });

  test("corpo ruim: sem e-mail/perfil, e-mail inválido, scopes que não é lista", async () => {
    const { call } = await env();
    expect((await call("POST", "/invites", { profile: "gerente" })).json.error).toBe(
      "invalid_request",
    );
    expect((await call("POST", "/invites", { email: "a@b.com" })).json.error).toBe(
      "invalid_request",
    );
    expect((await call("POST", "/invites", { email: "sem-arroba", profile: "gerente" })).status).toBe(
      400,
    );
    expect(
      (await call("POST", "/invites", { email: "x@y.com", profile: "gerente", scopes: "a" }))
        .status,
    ).toBe(400);
  });

  test("convite com dimensão usa entidade do tenant", async () => {
    const { call, pendingRows } = await env();
    const loja = (await call("POST", "/entities", { type: "loja", name: "L1" })).json.data;
    const ok = await call("POST", "/invites", {
      email: "a@b.com",
      profile: "lojista",
      dimensions: [{ dimension: "loja", entityId: loja.id }],
    });
    expect(ok.status).toBe(201);
    expect((await pendingRows())[0]!.grants[0]!.dimensions).toEqual([
      { dimension: "loja", entityId: loja.id },
    ]);
  });

  test("já pendente neste client: 409 duplicate_invite", async () => {
    const { call } = await env();
    await call("POST", "/invites", { email: "a@b.com", profile: "gerente" });
    const dup = await call("POST", "/invites", { email: "A@b.com", profile: "operador" });
    expect(dup.status).toBe(409);
    expect(dup.json.error).toBe("duplicate_invite");
  });

  test("convite do tenant já aberto por causa de outro app: soma o acesso deste client, sem novo e-mail", async () => {
    const { call, harness, app, inviteMails, pendingRows, tenantInvites } = await env();
    const b = await createSecondApp(harness, app);
    const sent = await harness.root.action(internal.tenantInvites.send, {
      actor: SYSTEM,
      tenantId: app.tenantId,
      email: "a@b.com",
    });
    await harness.root.mutation(internal.tenantInvites.setPendingAccess, {
      actor: SYSTEM,
      inviteId: sent.inviteId,
      clientId: b.clientDocId,
      grants: [{ profile: "operador" }],
    });
    const mailsBefore = (await inviteMails("a@b.com")).length;
    const res = await call("POST", "/invites", { email: "a@b.com", profile: "gerente" });
    expect(res.status).toBe(201);
    expect(res.json.data).toMatchObject({ status: "pending", id: sent.inviteId, emailSent: false });
    expect(await tenantInvites()).toHaveLength(1);
    expect((await pendingRows()).map((r) => r.clientId).sort()).toEqual(
      [app.clientDocId, b.clientDocId].sort(),
    );
    expect(await inviteMails("a@b.com")).toHaveLength(mailsBefore);
  });

  test("exige invites:write e token", async () => {
    const { harness, app } = await env();
    const readOnly = await clientToken(harness, app, "invites:read");
    const denied = await api(harness, app.slug, readOnly, "POST", "/invites", {
      email: "a@b.com",
      profile: "gerente",
    });
    expect(denied.status).toBe(403);
    expect(denied.json.error).toBe("insufficient_scope");
    expect((await api(harness, app.slug, null, "POST", "/invites", {})).status).toBe(401);
  });
});

describe("Management API: GET /invites", () => {
  test("lista só pendentes e dentro do prazo com acesso para este client, paginando por cursor", async () => {
    const { call, harness, app } = await env();
    for (const email of ["a@x.com", "b@x.com", "c@x.com"]) {
      await call("POST", "/invites", { email, profile: "gerente" });
    }
    const p1 = await call("GET", "/invites?limit=2");
    expect(p1.status).toBe(200);
    expect(p1.json.data).toHaveLength(2);
    expect(p1.json.nextCursor).toBeTruthy();
    expect(Object.keys(p1.json.data[0]).sort()).toEqual(
      ["email", "expiresAt", "grants", "id", "profile"].sort(),
    );
    const p2 = await call(
      "GET",
      `/invites?limit=2&cursor=${encodeURIComponent(p1.json.nextCursor)}`,
    );
    expect(p2.json.data).toHaveLength(1);
    expect(p2.json.nextCursor).toBeNull();
    const emails = [...p1.json.data, ...p2.json.data].map((i: { email: string }) => i.email);
    expect(emails.sort()).toEqual(["a@x.com", "b@x.com", "c@x.com"]);

    // vencido e revogado saem; convite do tenant sem acesso para este client nem aparece
    const [first] = p1.json.data;
    await harness.root.run((ctx) =>
      ctx.db.patch("tenantInvites", first.id as Id<"tenantInvites">, { expiresAt: Date.now() - 1 }),
    );
    await harness.root.action(internal.tenantInvites.send, {
      actor: SYSTEM,
      tenantId: app.tenantId,
      email: "sem-acesso@x.com",
    });
    const after = await call("GET", "/invites");
    expect(after.json.data).toHaveLength(2);
    expect(after.json.data.map((i: { id: string }) => i.id)).not.toContain(first.id);
  });

  test("exige invites:read; isolamento: cada app vê só os seus", async () => {
    const { call, harness, app } = await env();
    const b = await createSecondApp(harness, app);
    const tokenB = await clientToken(harness, b);
    const callB = (method: string, path: string, body?: unknown) =>
      api(harness, b.slug, tokenB, method, path, body);
    await call("POST", "/invites", { email: "a@x.com", profile: "gerente" });
    // usa o mesmo convite aberto do tenant para o app B só com o acesso do B
    await callB("POST", "/invites", { email: "b@x.com", profile: "operador" });
    expect(
      (await call("GET", "/invites")).json.data.map((i: { email: string }) => i.email),
    ).toEqual(["a@x.com"]);
    expect(
      (await callB("GET", "/invites")).json.data.map((i: { email: string }) => i.email),
    ).toEqual(["b@x.com"]);
    const writeOnly = await clientToken(harness, app, "invites:write");
    expect((await api(harness, app.slug, writeOnly, "GET", "/invites")).status).toBe(403);
  });
});

describe("Management API: DELETE /invites/:id", () => {
  test("convite só deste client: revoga o convite inteiro e audita", async () => {
    const { call, harness, app, pendingRows, tenantInvites } = await env();
    const id = (await call("POST", "/invites", { email: "a@x.com", profile: "gerente" })).json.data
      .id;
    const res = await call("DELETE", `/invites/${id}`);
    expect(res.status).toBe(200);
    expect(res.json.data).toEqual({ id, status: "revoked" });
    expect((await tenantInvites())[0]!.status).toBe("revoked");
    expect(await pendingRows()).toHaveLength(0);
    expect((await call("GET", "/invites")).json.data).toHaveLength(0);
    expect((await call("DELETE", `/invites/${id}`)).status).toBe(404);
    const row = (await auditRows(harness)).find((a) => a.action === "tenant_invite.revoked");
    expect(row?.actor).toEqual({ type: "client", clientId: app.clientDocId });
    expect(row?.details).toMatchObject({ origin: "management_api" });
  });

  test("convite com acesso pendente em outro app: tira só o acesso deste client e o convite segue valendo", async () => {
    const { call, harness, app, pendingRows, tenantInvites } = await env();
    const b = await createSecondApp(harness, app);
    const sent = await harness.root.action(internal.tenantInvites.send, {
      actor: SYSTEM,
      tenantId: app.tenantId,
      email: "a@x.com",
    });
    await harness.root.mutation(internal.tenantInvites.setPendingAccess, {
      actor: SYSTEM,
      inviteId: sent.inviteId,
      clientId: b.clientDocId,
      grants: [{ profile: "operador" }],
    });
    await call("POST", "/invites", { email: "a@x.com", profile: "gerente" });
    const res = await call("DELETE", `/invites/${sent.inviteId}`);
    expect(res.status).toBe(200);
    expect(res.json.data).toEqual({ id: sent.inviteId, status: "access_removed" });
    expect((await tenantInvites())[0]!.status).toBe("pending");
    expect((await pendingRows()).map((r) => r.clientId)).toEqual([b.clientDocId]);
    expect((await call("GET", "/invites")).json.data).toHaveLength(0);
    // agora o convite não tem mais nada deste client
    expect((await call("DELETE", `/invites/${sent.inviteId}`)).status).toBe(404);
  });

  test("isolamento: convite de outro app, id ruim ou inexistente: 404; exige invites:write", async () => {
    const { call, harness, app } = await env();
    const b = await createSecondApp(harness, app);
    const tokenB = await clientToken(harness, b);
    const inviteA = (await call("POST", "/invites", { email: "a@x.com", profile: "gerente" })).json
      .data.id;
    const hijack = await api(harness, b.slug, tokenB, "DELETE", `/invites/${inviteA}`);
    expect(hijack.status).toBe(404);
    expect((await call("GET", "/invites")).json.data).toHaveLength(1);
    expect((await call("DELETE", "/invites/lixo")).status).toBe(404);
    const readOnly = await clientToken(harness, app, "invites:read");
    expect((await api(harness, app.slug, readOnly, "DELETE", `/invites/${inviteA}`)).status).toBe(
      403,
    );
  });
});
