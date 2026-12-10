import { api as convexApi, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { hashClientSecret } from "../../convex/lib/clientSecret";
import { MANAGEMENT_SCOPES } from "../../convex/lib/managementScopes";
import { extractEmailCode, sentEmails } from "../auth/setup";
import { createOidcTest, createTenantAndClient, type OidcTestHarness } from "../oidc/setup";

export const SECRET = "mgmt-secret-mgmt-secret-1234";
const SYSTEM = { type: "system" as const };

export type MgmtApp = {
  slug: string;
  tenantId: Id<"tenants">;
  clientDocId: Id<"clients">;
  clientId: string;
};

/** Ambiente: tenant `mmlo` com o app A (confidencial, todos os escopos) e o accessSchema de teste. */
export async function createMgmtEnv() {
  const harness = createOidcTest();
  const a = await createTenantAndClient(harness, {
    slug: "mmlo",
    name: "App A",
    type: "confidential",
    secret: SECRET,
    signupMode: "invite",
    redirectUris: ["https://a.mmlo.app/cb"],
    managementScopes: [...MANAGEMENT_SCOPES],
  });
  for (const key of ["regional", "loja"]) {
    await harness.root.mutation(internal.entities.createType, {
      actor: SYSTEM,
      tenantId: a.tenantId,
      key,
      name: key,
    });
  }
  await setSchema(harness, a.clientDocId);
  return { harness, app: a as MgmtApp };
}

export async function setSchema(harness: OidcTestHarness, clientId: Id<"clients">) {
  await harness.root.mutation(internal.accessSchema.set, {
    actor: SYSTEM,
    clientId,
    profiles: [
      { key: "gerente", dimensions: [] },
      { key: "operador", dimensions: [] },
      { key: "lojista", dimensions: ["loja"] },
    ],
    scopes: [{ key: "relatorios" }],
    modifiers: [],
    dimensions: [{ key: "loja", entityType: "loja" }],
  });
}

/** Segundo app no MESMO tenant (para testar isolamento por client). */
export async function createSecondApp(harness: OidcTestHarness, app: MgmtApp): Promise<MgmtApp> {
  const clientDocId = await harness.root.mutation(internal.clients.create, {
    actor: SYSTEM,
    tenantId: app.tenantId,
    name: "App B",
    type: "confidential",
    secretHash: await hashClientSecret(SECRET),
    redirectUris: ["https://b.mmlo.app/cb"],
    signupMode: "invite",
    managementScopes: [...MANAGEMENT_SCOPES],
  });
  await setSchema(harness, clientDocId);
  const doc = await harness.root.run((ctx) => ctx.db.get("clients", clientDocId));
  return { ...app, clientDocId, clientId: doc!.clientId };
}

/** Obtém access token `client_credentials` pelo /token. */
export async function clientToken(
  harness: OidcTestHarness,
  app: { slug: string; clientId: string },
  scope?: string,
): Promise<string> {
  const body = new URLSearchParams({
    grant_type: "client_credentials",
    client_id: app.clientId,
    client_secret: SECRET,
    ...(scope === undefined ? {} : { scope }),
  });
  const res = await harness.root.fetch(`/t/${app.slug}/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
  });
  if (res.status !== 200) throw new Error(`token falhou: ${res.status} ${await res.text()}`);
  return (await res.json()).access_token as string;
}

/** Chama a Management API. */
export async function api(
  harness: OidcTestHarness,
  slug: string,
  token: string | null,
  method: string,
  path: string,
  body?: unknown,
) {
  const res = await harness.root.fetch(`/t/${slug}/api/v1${path}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, headers: res.headers, json: text ? JSON.parse(text) : null };
}

export async function mkUser(harness: OidcTestHarness): Promise<Id<"users">> {
  return await harness.root.run((ctx) => ctx.db.insert("users", { createdAt: Date.now() }));
}

export async function grantTo(
  harness: OidcTestHarness,
  clientId: Id<"clients">,
  userId: Id<"users">,
  profile: string,
  scopes: string[] = [],
) {
  await harness.root.mutation(internal.grants.grant, {
    actor: SYSTEM,
    clientId,
    userId,
    profile,
    scopes,
  });
}

export async function auditRows(harness: OidcTestHarness) {
  return await harness.root.run((ctx) => ctx.db.query("auditLog").collect());
}

/** Usuário que já é membro do tenant (tem "conta" nele), sem e-mail verificado. */
export async function mkMember(
  harness: OidcTestHarness,
  tenantId: Id<"tenants">,
): Promise<Id<"users">> {
  const userId = await mkUser(harness);
  await harness.root.run((ctx) =>
    ctx.db.insert("tenantMembers", { tenantId, userId, role: "member" }),
  );
  return userId;
}

/** Marca um perfil como `atLeastOne` no accessSchema de teste (mantém o resto). */
export async function requireAtLeastOne(
  harness: OidcTestHarness,
  clientId: Id<"clients">,
  profile: string,
) {
  await harness.root.mutation(internal.accessSchema.set, {
    actor: SYSTEM,
    clientId,
    profiles: [
      { key: "gerente", dimensions: [], ...(profile === "gerente" ? { atLeastOne: true } : {}) },
      { key: "operador", dimensions: [] },
      { key: "lojista", dimensions: ["loja"] },
    ],
    scopes: [{ key: "relatorios" }],
    modifiers: [],
    dimensions: [{ key: "loja", entityType: "loja" }],
  });
}

const PASSWORD = "correct-horse-battery-staple-42!";

/** Cadastra uma conta de verdade (e-mail verificado) e a torna membro do tenant. */
export async function signUpMember(
  harness: OidcTestHarness,
  tenantId: Id<"tenants">,
  email: string,
): Promise<Id<"users">> {
  const { root, client: t } = harness;
  const s = await t.mutation(convexApi.auth.signUpWithEmailPassword, {
    email,
    password: PASSWORD,
  });
  if (!s.success) throw new Error("signUp");
  const mail = [...(await sentEmails(root))].reverse().find((e) => e.to.includes(email))!;
  const done = await t.mutation(convexApi.auth.completeSignUpWithEmailPassword, {
    emailCode: extractEmailCode(mail),
    browserSecret: s.browserSecret,
  });
  if (done.status !== "complete") throw new Error("verify");
  const userId = done.tokens.userId as Id<"users">;
  await root.run((ctx) => ctx.db.insert("tenantMembers", { tenantId, userId, role: "member" }));
  return userId;
}
