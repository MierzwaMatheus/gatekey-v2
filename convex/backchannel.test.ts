import { createLocalJWKSet, decodeProtectedHeader, jwtVerify, type JWK } from "jose";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { createOidcTest, createTenantAndClient } from "../tests/oidc/setup";

const system = { type: "system" as const };
const URI = "https://app.example.com/gatekey/logout";
const EVENT = "http://schemas.openid.net/event/backchannel-logout";

type Call = { url: string; init: RequestInit };

let calls: Call[] = [];
let responses: Array<number | "throw"> = [];

beforeEach(() => {
  vi.useFakeTimers();
  calls = [];
  responses = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const next = responses.shift() ?? 204;
    if (next === "throw") throw new Error("ECONNREFUSED");
    return new Response(null, { status: next });
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function setup(opts: { uri?: string | null; grantChanges?: boolean } = {}) {
  const h = createOidcTest();
  const { tenantId, clientDocId, clientId } = await createTenantAndClient(h, { slug: "mmlo" });
  const uri = opts.uri === undefined ? URI : opts.uri;
  if (uri) {
    await h.root.mutation(internal.clients.update, {
      actor: system,
      clientId: clientDocId,
      backchannelLogoutUri: uri,
      ...(opts.grantChanges ? { backchannelOnGrantChange: true } : {}),
    });
  }
  await h.root.mutation(internal.entities.createType, {
    actor: system,
    tenantId,
    key: "regional",
    name: "Regional",
  });
  const sul = await h.root.mutation(internal.entities.create, {
    actor: system,
    tenantId,
    type: "regional",
    name: "Sul",
  });
  const norte = await h.root.mutation(internal.entities.create, {
    actor: system,
    tenantId,
    type: "regional",
    name: "Norte",
  });
  await h.root.mutation(internal.accessSchema.set, {
    actor: system,
    clientId: clientDocId,
    profiles: [
      { key: "member", dimensions: [] },
      { key: "gerente", dimensions: ["regional"] },
    ],
    scopes: [],
    modifiers: [],
    dimensions: [{ key: "regional", entityType: "regional" }],
  });
  const newUser = () => h.root.run((ctx) => ctx.db.insert("users", { createdAt: Date.now() }));
  const ana = await newUser();
  const grant = (userId: Id<"users">, profile = "member", regional?: Id<"entities">) =>
    h.root.mutation(internal.grants.grant, {
      actor: system,
      clientId: clientDocId,
      userId,
      profile,
      ...(regional ? { dimensions: [{ dimension: "regional", entityId: regional }] } : {}),
    });
  await grant(ana);
  return { h, t: h.root, tenantId, clientDocId, clientId, ana, newUser, grant, sul, norte };
}

async function flush(t: { finishAllScheduledFunctions: (f: () => void) => Promise<void> }) {
  await t.finishAllScheduledFunctions(vi.runAllTimers);
}

function formToken(call: Call): string {
  expect((call.init.headers as Record<string, string>)["Content-Type"]).toBe(
    "application/x-www-form-urlencoded",
  );
  expect(call.init.method).toBe("POST");
  const params = new URLSearchParams(String(call.init.body));
  expect([...params.keys()]).toEqual(["logout_token"]);
  return params.get("logout_token")!;
}

async function jwks(h: Awaited<ReturnType<typeof setup>>["h"]) {
  const res = await h.root.fetch("/t/mmlo/jwks");
  return createLocalJWKSet((await res.json()) as { keys: JWK[] });
}

async function audit(t: Awaited<ReturnType<typeof setup>>["t"], action: string) {
  return await t.run(async (ctx) =>
    (await ctx.db.query("auditLog").collect()).filter((a) => a.action === action),
  );
}

describe("back-channel logout: entrega", () => {
  test("suspender envia um logout_token assinado pelo chaveiro do tenant", async () => {
    const { h, t, clientDocId, clientId, ana } = await setup();
    await t.mutation(internal.suspension.suspend, {
      actor: system,
      clientId: clientDocId,
      userId: ana,
    });
    await flush(t);

    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(URI);
    const token = formToken(calls[0]!);
    const header = decodeProtectedHeader(token);
    expect(header).toMatchObject({ alg: "RS256", typ: "logout+jwt" });
    expect(header.kid).toBeTruthy();

    const { payload } = await jwtVerify(token, await jwks(h), {
      issuer: "https://auth.mmlo.app/t/mmlo",
      audience: clientId,
      typ: "logout+jwt",
    });
    const gv = await t.query(internal.grants.getVersion, { userId: ana, clientId: clientDocId });
    expect(payload.sub).toBe(ana);
    expect(payload.gv).toBe(gv);
    expect(payload.events).toEqual({ [EVENT]: {} });
    expect(payload.jti).toBeTruthy();
    expect(payload).not.toHaveProperty("nonce");
    expect(payload).not.toHaveProperty("sid");
    expect(payload.exp! - payload.iat!).toBe(120);
  });

  test("sem backchannelLogoutUri no client, nada é enviado", async () => {
    const { t, clientDocId, ana } = await setup({ uri: null });
    await t.mutation(internal.suspension.suspend, {
      actor: system,
      clientId: clientDocId,
      userId: ana,
    });
    await flush(t);
    expect(calls).toHaveLength(0);
    expect(await audit(t, "backchannel.sent")).toHaveLength(0);
  });

  test("registra backchannel.sent no audit log sem o token nem a query da URL", async () => {
    const { t, clientDocId, ana } = await setup({ uri: `${URI}?secret=abc` });
    await t.mutation(internal.suspension.suspend, {
      actor: system,
      clientId: clientDocId,
      userId: ana,
    });
    await flush(t);
    const [entry] = await audit(t, "backchannel.sent");
    expect(entry).toBeDefined();
    expect(entry!.clientId).toBe(clientDocId);
    expect(entry!.target).toEqual({ type: "user", id: ana });
    const text = JSON.stringify(entry);
    expect(text).not.toContain("secret=abc");
    expect(text).not.toContain("logout_token");
    expect(text).not.toContain("eyJ");
    expect(entry!.details).toMatchObject({ attempt: 1, outcome: "ok" });
    expect("status" in (entry!.details as Record<string, unknown>)).toBe(false);
  });

  test("tenta 3 vezes com espera crescente e registra cada falha", async () => {
    const { t, clientDocId, ana } = await setup();
    responses = [500, "throw", 200];
    await t.mutation(internal.suspension.suspend, {
      actor: system,
      clientId: clientDocId,
      userId: ana,
    });
    await flush(t);
    expect(calls).toHaveLength(3);
    const failed = await audit(t, "backchannel.failed");
    expect(failed).toHaveLength(2);
    expect(failed.map((f) => (f.details as { attempt: number }).attempt)).toEqual([1, 2]);
    expect(failed.every((f) => (f.details as { final: boolean }).final === false)).toBe(true);
    expect(failed.every((f) => (f.details as { outcome: string }).outcome === "failed")).toBe(true);
    expect(failed.every((f) => !("status" in (f.details as Record<string, unknown>)))).toBe(true);
    expect(failed.every((f) => !("error" in (f.details as Record<string, unknown>)))).toBe(true);
    expect(await audit(t, "backchannel.sent")).toHaveLength(1);
    // Cada tentativa assina um token novo (exp curto): jti diferente.
    const jtis = calls.map(
      (c) =>
        JSON.parse(atob(formToken(c).split(".")[1]!.replace(/-/g, "+").replace(/_/g, "/"))).jti,
    );
    expect(new Set(jtis).size).toBe(3);
  });

  test("desiste depois da terceira falha", async () => {
    const { t, clientDocId, ana } = await setup();
    responses = [500, 503, 502, 200];
    await t.mutation(internal.suspension.suspend, {
      actor: system,
      clientId: clientDocId,
      userId: ana,
    });
    await flush(t);
    expect(calls).toHaveLength(3);
    const failed = await audit(t, "backchannel.failed");
    expect(failed).toHaveLength(3);
    expect((failed[2]!.details as { final: boolean }).final).toBe(true);
    expect(await audit(t, "backchannel.sent")).toHaveLength(0);
  });

  test("não segue redirecionamento", async () => {
    const { t, clientDocId, ana } = await setup();
    responses = [302, 302, 302];
    await t.mutation(internal.suspension.suspend, {
      actor: system,
      clientId: clientDocId,
      userId: ana,
    });
    await flush(t);
    expect((calls[0]!.init as { redirect?: string }).redirect).toBe("manual");
    expect(await audit(t, "backchannel.sent")).toHaveLength(0);
  });
});

function gvOf(call: Call): number {
  return JSON.parse(atob(formToken(call).split(".")[1]!.replace(/-/g, "+").replace(/_/g, "/"))).gv;
}

describe("back-channel logout: quando dispara", () => {
  test("revogar o último grant avisa com o gv novo", async () => {
    const { t, clientDocId, newUser, grant, sul } = await setup();
    const bia = await newUser();
    await grant(bia, "gerente", sul);
    await flush(t);
    calls = [];
    const [only] = await t.query(internal.grants.listForUserClient, {
      userId: bia,
      clientId: clientDocId,
    });

    const gv = await t.mutation(internal.grants.revoke, { actor: system, grantId: only!._id });
    await flush(t);
    expect(calls).toHaveLength(1);
    expect(gvOf(calls[0]!)).toBe(gv);
  });

  test("setForUserClient: esvaziar avisa uma vez", async () => {
    const { t, clientDocId, ana } = await setup();
    const gv = await t.mutation(internal.grants.setForUserClient, {
      actor: system,
      clientId: clientDocId,
      userId: ana,
      grants: [],
    });
    await flush(t);
    expect(calls).toHaveLength(1);
    expect(gvOf(calls[0]!)).toBe(gv);
  });

  test("setForUserClient com a pessoa que já não tinha acesso não avisa", async () => {
    const { t, clientDocId, newUser } = await setup();
    const bia = await newUser();
    await t.mutation(internal.grants.setForUserClient, {
      actor: system,
      clientId: clientDocId,
      userId: bia,
      grants: [],
    });
    await flush(t);
    expect(calls).toHaveLength(0);
  });

  test("bloqueio geral da conta avisa cada app com acesso e sobe o gv", async () => {
    const { h, t, tenantId, clientDocId, ana } = await setup();
    const otherId = await t.mutation(internal.clients.create, {
      actor: system,
      tenantId,
      name: "Outro",
      publicId: "outro",
      type: "public",
      redirectUris: ["https://outro.example.com/cb"],
      backchannelLogoutUri: "https://outro.example.com/logout",
    });
    await t.mutation(internal.accessSchema.set, {
      actor: system,
      clientId: otherId,
      profiles: [{ key: "member", dimensions: [] }],
      scopes: [],
      modifiers: [],
      dimensions: [],
    });
    await t.mutation(internal.grants.grant, {
      actor: system,
      clientId: otherId,
      userId: ana,
      profile: "member",
    });
    const before = await t.query(internal.grants.getVersion, {
      userId: ana,
      clientId: clientDocId,
    });

    await t.mutation(internal.oidc.store.blockUser, { userId: ana, reason: "account_disabled" });
    await flush(t);

    expect(calls.map((c) => c.url).sort()).toEqual([URI, "https://outro.example.com/logout"]);
    expect(await t.query(internal.grants.getVersion, { userId: ana, clientId: clientDocId })).toBe(
      before + 1,
    );
    expect(h).toBeDefined();
  });

  test("bloqueio só de um client avisa só esse client", async () => {
    const { t, clientDocId, ana } = await setup();
    await t.mutation(internal.oidc.store.blockUser, { userId: ana, clientId: clientDocId });
    await flush(t);
    expect(calls).toHaveLength(1);
  });
});

describe("back-channel: troca de grants que mantém o acesso", () => {
  test("conceder outro grant a quem já tem acesso avisa com o gv novo", async () => {
    const { t, clientDocId, newUser, grant, sul, norte } = await setup({ grantChanges: true });
    const bia = await newUser();
    await grant(bia, "gerente", sul);
    await flush(t);
    expect(calls).toHaveLength(0); // primeira concessão: ninguém tem token ainda

    await grant(bia, "gerente", norte);
    await flush(t);
    expect(calls).toHaveLength(1);
    const gv = await t.query(internal.grants.getVersion, { userId: bia, clientId: clientDocId });
    expect(gvOf(calls[0]!)).toBe(gv);
    expect(JSON.parse(atob(formToken(calls[0]!).split(".")[1]!)).sub).toBe(bia);
  });

  test("revogar um de vários grants avisa com o gv novo", async () => {
    const { t, clientDocId, newUser, grant, sul, norte } = await setup({ grantChanges: true });
    const bia = await newUser();
    await grant(bia, "gerente", sul);
    await grant(bia, "gerente", norte);
    await flush(t);
    calls = [];
    const grants = await t.query(internal.grants.listForUserClient, {
      userId: bia,
      clientId: clientDocId,
    });
    const gv = await t.mutation(internal.grants.revoke, { actor: system, grantId: grants[0]!._id });
    await flush(t);
    expect(calls).toHaveLength(1);
    expect(gvOf(calls[0]!)).toBe(gv);
  });

  test("setForUserClient trocando o perfil manda um único aviso com o gv novo", async () => {
    const { t, clientDocId, ana, sul, norte } = await setup({ grantChanges: true });
    await flush(t);
    calls = [];
    const gv = await t.mutation(internal.grants.setForUserClient, {
      actor: system,
      clientId: clientDocId,
      userId: ana,
      grants: [
        { profile: "gerente", dimensions: [{ dimension: "regional", entityId: sul }] },
        { profile: "gerente", dimensions: [{ dimension: "regional", entityId: norte }] },
      ],
    });
    await flush(t);
    expect(calls).toHaveLength(1);
    expect(gvOf(calls[0]!)).toBe(gv);
  });

  test("setForUserClient sem mudança real não avisa", async () => {
    const { t, clientDocId, ana } = await setup({ grantChanges: true });
    await flush(t);
    calls = [];
    await t.mutation(internal.grants.setForUserClient, {
      actor: system,
      clientId: clientDocId,
      userId: ana,
      grants: [{ profile: "member" }],
    });
    await flush(t);
    expect(calls).toHaveLength(0);
  });

  test("sem a opção ligada no client, trocar grants não avisa (apps com SDK antigo)", async () => {
    const { t, clientDocId, newUser, grant, sul, norte } = await setup();
    const bia = await newUser();
    await grant(bia, "gerente", sul);
    await grant(bia, "gerente", norte);
    await t.mutation(internal.grants.setForUserClient, {
      actor: system,
      clientId: clientDocId,
      userId: bia,
      grants: [{ profile: "member" }],
    });
    await flush(t);
    expect(calls).toHaveLength(0);

    // Perder o acesso continua avisando, com ou sem a opção.
    await t.mutation(internal.grants.setForUserClient, {
      actor: system,
      clientId: clientDocId,
      userId: bia,
      grants: [],
    });
    await flush(t);
    expect(calls).toHaveLength(1);
  });

  test("clients.update liga e desliga a opção", async () => {
    const { t, clientDocId } = await setup();
    await t.mutation(internal.clients.update, {
      actor: system,
      clientId: clientDocId,
      backchannelOnGrantChange: true,
    });
    const on = await t.run((ctx) => ctx.db.get("clients", clientDocId));
    expect(on?.backchannelOnGrantChange).toBe(true);
    await t.mutation(internal.clients.update, {
      actor: system,
      clientId: clientDocId,
      backchannelOnGrantChange: false,
    });
    const off = await t.run((ctx) => ctx.db.get("clients", clientDocId));
    expect(off?.backchannelOnGrantChange).toBe(false);
  });
});

describe("back-channel logout: reativação", () => {
  test("tokens depois de reativar têm gv maior que o do logout_token", async () => {
    const { t, clientDocId, ana } = await setup();
    await t.mutation(internal.suspension.suspend, {
      actor: system,
      clientId: clientDocId,
      userId: ana,
    });
    await flush(t);
    const logoutGv = JSON.parse(
      atob(formToken(calls[0]!).split(".")[1]!.replace(/-/g, "+").replace(/_/g, "/")),
    ).gv as number;

    await t.mutation(internal.suspension.reactivate, {
      actor: system,
      clientId: clientDocId,
      userId: ana,
    });
    await flush(t);
    expect(calls).toHaveLength(1); // reativar não envia nada

    const ctx = await t.query(internal.oidc.store.getUserTokenContext, {
      userId: ana,
      clientDocId,
    });
    expect(ctx.gv).toBeGreaterThan(logoutGv);
  });
});
