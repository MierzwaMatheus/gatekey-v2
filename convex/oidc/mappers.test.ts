import { createLocalJWKSet, decodeJwt, jwtVerify, type JWTPayload } from "jose";
import { describe, expect, test } from "vitest";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { Mapper } from "../lib/validators";
import { TOKEN_SIZE_LIMIT_BYTES } from "./issueTokens";
import { computeS256Challenge } from "./pkce";
import { createOidcTest, createTenantAndClient, createVerifiedUser } from "../../tests/oidc/setup";

const VERIFIER = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
const system = { type: "system" as const };
const REDIRECT = "https://app.mmlo.app/callback";

type Harness = ReturnType<typeof createOidcTest>;

/**
 * Tenant "mmlo" com um client de pedidos: perfis `gerente` (por unidade) e `admin`
 * (exclusivo), entidades do tipo `loja`, e a Alice com dois grants de gerente.
 */
async function setup(opts: { metadata?: Record<string, unknown> } = {}) {
  const harness = createOidcTest();
  const { tenantId, clientDocId, clientId } = await createTenantAndClient(harness, {
    slug: "mmlo",
    name: "Pedidos",
    signupMode: "invite",
    redirectUris: [REDIRECT],
  });
  await harness.root.mutation(internal.entities.createType, {
    actor: system,
    tenantId,
    key: "loja",
    name: "Loja",
  });
  const lojaSp = await harness.root.mutation(internal.entities.create, {
    actor: system,
    tenantId,
    type: "loja",
    name: "Loja SP",
    externalId: "loja-sp",
  });
  const lojaRj = await harness.root.mutation(internal.entities.create, {
    actor: system,
    tenantId,
    type: "loja",
    name: "Loja RJ",
  });
  await harness.root.mutation(internal.accessSchema.set, {
    actor: system,
    clientId: clientDocId,
    profiles: [
      { key: "admin", dimensions: [] },
      { key: "gerente", dimensions: ["unidade"] },
    ],
    scopes: [{ key: "pedidos:ler" }, { key: "pedidos:escrever" }],
    modifiers: [{ key: "pode_estornar" }],
    dimensions: [{ key: "unidade", entityType: "loja" }],
  });
  const user = await createVerifiedUser(harness, "alice@mmlo.app");
  const grant = (entityId: Id<"entities">, scopes: string[], modifiers: string[]) =>
    harness.root.mutation(internal.grants.grant, {
      actor: system,
      clientId: clientDocId,
      userId: user.userId,
      profile: "gerente",
      scopes,
      modifiers,
      dimensions: [{ dimension: "unidade", entityId }],
    });
  await grant(lojaSp, ["pedidos:ler", "pedidos:escrever"], ["pode_estornar"]);
  await grant(lojaRj, ["pedidos:ler"], []);
  await harness.root.mutation(internal.userProfiles.setMetadata, {
    actor: system,
    userId: user.userId,
    metadata: opts.metadata ?? {
      name: "Alice Souza",
      picture: "https://cdn.mmlo.app/alice.png",
      departamento: "financeiro",
    },
  });
  const setMappers = (mappers: Mapper[]) =>
    harness.root.mutation(internal.clients.update, {
      actor: system,
      clientId: clientDocId,
      mappers,
    });
  return { harness, tenantId, clientDocId, clientId, user, lojaRj, setMappers };
}

async function login(
  harness: Harness,
  clientId: string,
  asUser: Awaited<ReturnType<typeof createVerifiedUser>>["asUser"],
  scope = "openid profile email",
) {
  const challenge = await computeS256Challenge(VERIFIER);
  const authRes = await harness.root.fetch(
    `/t/mmlo/authorize?response_type=code&client_id=${clientId}&redirect_uri=${encodeURIComponent(
      REDIRECT,
    )}&code_challenge=${challenge}&code_challenge_method=S256&scope=${encodeURIComponent(
      scope,
    )}&state=s1&nonce=n-1`,
  );
  const requestId = new URL(authRes.headers.get("location")!).searchParams.get("auth_request")!;
  const completed = await asUser.mutation(api.oidc.authorize.completeAuthorization, {
    requestId,
    approveConsent: true,
  });
  if (completed.status !== "complete") throw new Error("expected complete");
  const code = new URL(completed.redirectUrl).searchParams.get("code")!;
  const res = await harness.root.fetch("/t/mmlo/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      client_id: clientId,
      redirect_uri: REDIRECT,
      code,
      code_verifier: VERIFIER,
    }).toString(),
  });
  expect(res.status).toBe(200);
  return (await res.json()) as {
    access_token: string;
    id_token?: string;
    refresh_token: string;
  };
}

async function verify(harness: Harness, token: string, clientId: string): Promise<JWTPayload> {
  const jwks = createLocalJWKSet(await (await harness.root.fetch("/t/mmlo/jwks")).json());
  const { payload } = await jwtVerify(token, jwks, {
    issuer: "https://auth.mmlo.app/t/mmlo",
    audience: clientId,
  });
  return payload;
}

describe("validação dos mappers ao salvar o client", () => {
  test("editar o client com mapper em claim intocável é recusado com mensagem clara", async () => {
    const { setMappers } = await setup();
    await expect(setMappers([{ kind: "fixedClaim", claim: "iat", value: 1 }])).rejects.toThrow(
      /RESERVED_CLAIM.*Mapper 1 \(fixedClaim\): a claim .*iat.* é intocável/,
    );
    await expect(
      setMappers([
        { kind: "fixedClaim", claim: "ok", value: 1 },
        { kind: "flattenGrants", claim: "lista", template: "{perfil}" },
      ]),
    ).rejects.toThrow(/INVALID_MAPPER.*Mapper 2 \(flattenGrants\).*\{perfil\} desconhecido/);
    await expect(
      setMappers([{ kind: "userAttribute", claim: "dep", path: "departamento" }]),
    ).rejects.toThrow(/INVALID_MAPPER.*metadata\.departamento/);
  });
});

describe("mappers aplicados no /token", () => {
  test("block desliga grants e profile do access token", async () => {
    const { harness, clientId, user, setMappers } = await setup();
    await setMappers([
      { kind: "block", block: "grants", enabled: false },
      { kind: "block", block: "profile", enabled: false },
    ]);
    const tokens = await login(harness, clientId, user.asUser);
    const at = await verify(harness, tokens.access_token, clientId);
    expect(at).not.toHaveProperty("grants");
    expect(at).not.toHaveProperty("profile");
    expect(at.roles).toEqual(["gerente"]);
  });

  test("rename troca o nome da claim", async () => {
    const { harness, clientId, user, setMappers } = await setup();
    await setMappers([{ kind: "rename", from: "roles", to: "perfis" }]);
    const at = await verify(
      harness,
      (await login(harness, clientId, user.asUser)).access_token,
      clientId,
    );
    expect(at).not.toHaveProperty("roles");
    expect(at.perfis).toEqual(["gerente"]);
  });

  test("flattenGrants achata os grants em array de strings", async () => {
    const { harness, clientId, user, lojaRj, setMappers } = await setup();
    await setMappers([
      { kind: "flattenGrants", claim: "unidades", template: "{profile}:{dimension.unidade}" },
    ]);
    const at = await verify(
      harness,
      (await login(harness, clientId, user.asUser)).access_token,
      clientId,
    );
    expect(at.unidades).toEqual(["gerente:loja-sp", `gerente:${lojaRj}`]);
  });

  test("fixedClaim grava valor fixo", async () => {
    const { harness, clientId, user, setMappers } = await setup();
    await setMappers([{ kind: "fixedClaim", claim: "app.plano", value: "pro" }]);
    const at = await verify(
      harness,
      (await login(harness, clientId, user.asUser)).access_token,
      clientId,
    );
    expect(at.app).toEqual({ plano: "pro" });
  });

  test("userAttribute lê do metadata do usuário", async () => {
    const { harness, clientId, user, setMappers } = await setup();
    await setMappers([
      { kind: "userAttribute", claim: "departamento", path: "metadata.departamento" },
    ]);
    const at = await verify(
      harness,
      (await login(harness, clientId, user.asUser)).access_token,
      clientId,
    );
    expect(at.departamento).toBe("financeiro");
  });

  test("preset keycloak no access token e no id_token", async () => {
    const { harness, clientId, user, setMappers } = await setup();
    await setMappers([
      { kind: "preset", preset: "keycloak", targets: ["access_token", "id_token"] },
    ]);
    const tokens = await login(harness, clientId, user.asUser);
    for (const token of [tokens.access_token, tokens.id_token!]) {
      const payload = await verify(harness, token, clientId);
      expect(payload.realm_access).toEqual({ roles: ["gerente"] });
      expect(payload.resource_access).toEqual({ [clientId]: { roles: ["gerente"] } });
      expect(payload.preferred_username).toBe("alice@mmlo.app");
      expect(payload.email).toBe("alice@mmlo.app");
      expect(payload.email_verified).toBe(true);
    }
  });

  test("mappers também valem no refresh", async () => {
    const { harness, clientId, user, setMappers } = await setup();
    await setMappers([{ kind: "fixedClaim", claim: "tier", value: "pro" }]);
    const tokens = await login(harness, clientId, user.asUser);
    const res = await harness.root.fetch("/t/mmlo/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        client_id: clientId,
        refresh_token: tokens.refresh_token,
      }).toString(),
    });
    const refreshed = await res.json();
    expect(decodeJwt(refreshed.access_token).tier).toBe("pro");
  });

  test("mapper em claim intocável gravado por fora da validação é ignorado na emissão", async () => {
    const { harness, clientDocId, clientId, user } = await setup();
    await harness.root.run(async (ctx) => {
      await ctx.db.patch("clients", clientDocId, {
        mappers: [
          { kind: "fixedClaim", claim: "sub", value: "outro" },
          { kind: "fixedClaim", claim: "gv", value: 999 },
          { kind: "rename", from: "roles", to: "exp" },
          { kind: "fixedClaim", claim: "iss", value: "https://evil" },
          { kind: "fixedClaim", claim: "aud", value: "outro-app" },
          { kind: "fixedClaim", claim: "ok", value: true },
        ],
      });
    });
    const tokens = await login(harness, clientId, user.asUser);
    const at = await verify(harness, tokens.access_token, clientId);
    expect(at.sub).toBe(user.userId);
    expect(at.gv).toBe(2);
    expect(at.roles).toEqual(["gerente"]);
    expect(typeof at.exp).toBe("number");
    expect(at.ok).toBe(true);
  });
});

describe("id_token e /userinfo", () => {
  test("id_token traz nome e foto com escopo profile e mappers com alvo id_token", async () => {
    const { harness, clientId, user, setMappers } = await setup();
    await setMappers([
      {
        kind: "userAttribute",
        claim: "departamento",
        path: "metadata.departamento",
        targets: ["id_token"],
      },
    ]);
    const tokens = await login(harness, clientId, user.asUser);
    const id = await verify(harness, tokens.id_token!, clientId);
    expect(id).toMatchObject({
      email: "alice@mmlo.app",
      email_verified: true,
      name: "Alice Souza",
      picture: "https://cdn.mmlo.app/alice.png",
      departamento: "financeiro",
      nonce: "n-1",
    });
    const at = await verify(harness, tokens.access_token, clientId);
    expect(at).not.toHaveProperty("departamento");
  });

  test("/userinfo devolve claims padrão e as dos mappers com alvo userinfo", async () => {
    const { harness, clientId, user, setMappers } = await setup();
    await setMappers([
      { kind: "preset", preset: "keycloak", targets: ["userinfo"] },
      { kind: "fixedClaim", claim: "tier", value: "pro", targets: ["userinfo"] },
    ]);
    const tokens = await login(harness, clientId, user.asUser);
    const res = await harness.root.fetch("/t/mmlo/userinfo", {
      headers: { Authorization: `Bearer ${tokens.access_token}` },
    });
    expect(await res.json()).toEqual({
      sub: user.userId,
      email: "alice@mmlo.app",
      email_verified: true,
      name: "Alice Souza",
      picture: "https://cdn.mmlo.app/alice.png",
      preferred_username: "alice@mmlo.app",
      realm_access: { roles: ["gerente"] },
      resource_access: { [clientId]: { roles: ["gerente"] } },
      tier: "pro",
    });
  });
});

describe("limite de tamanho do token", () => {
  test("access token acima do limite sai sem os blocos opcionais e vai ao audit log", async () => {
    const big = "x".repeat(TOKEN_SIZE_LIMIT_BYTES);
    const { harness, tenantId, clientId, user, setMappers } = await setup({
      metadata: { name: "Alice", bio: big },
    });
    await setMappers([
      {
        kind: "userAttribute",
        claim: "bio",
        path: "metadata.bio",
        targets: ["access_token", "id_token"],
      },
    ]);
    const tokens = await login(harness, clientId, user.asUser);
    expect(tokens.access_token.length).toBeLessThanOrEqual(TOKEN_SIZE_LIMIT_BYTES);
    const at = await verify(harness, tokens.access_token, clientId);
    expect(at.gk_truncated).toBe(true);
    expect(at.gv).toBe(2);
    expect(at.access).toEqual({
      profiles: ["gerente"],
      scopes: ["pedidos:escrever", "pedidos:ler"],
      modifiers: ["pode_estornar"],
    });
    for (const dropped of ["bio", "grants", "roles", "profile"]) {
      expect(at).not.toHaveProperty(dropped);
    }

    const id = await verify(harness, tokens.id_token!, clientId);
    expect(id).not.toHaveProperty("bio");
    expect(id.gk_truncated).toBe(true);
    expect(id.email).toBe("alice@mmlo.app");

    const logs = await harness.root.query(internal.audit.listByTenant, { tenantId });
    const truncated = logs.filter((l) => l.action === "oidc.token_truncated");
    expect(truncated.map((l) => (l.details as { token: string }).token).sort()).toEqual([
      "access_token",
      "id_token",
    ]);
    expect(truncated[0]!.details).toMatchObject({
      limit: TOKEN_SIZE_LIMIT_BYTES,
      level: expect.any(String),
    });
    expect((truncated[0]!.details as { size: number }).size).toBeGreaterThan(
      TOKEN_SIZE_LIMIT_BYTES,
    );
  });

  test("token dentro do limite não vai ao audit log", async () => {
    const { harness, tenantId, clientId, user } = await setup();
    const tokens = await login(harness, clientId, user.asUser);
    expect(decodeJwt(tokens.access_token)).not.toHaveProperty("gk_truncated");
    const logs = await harness.root.query(internal.audit.listByTenant, { tenantId });
    expect(logs.some((l) => l.action === "oidc.token_truncated")).toBe(false);
  });
});

describe("ponta a ponta pelo /token", () => {
  test("token final com base fixa, mappers e preset Keycloak", async () => {
    const { harness, clientId, user, lojaRj, setMappers } = await setup();
    await setMappers([
      { kind: "preset", preset: "keycloak" },
      { kind: "flattenGrants", claim: "unidades", template: "{profile}:{dimension.unidade}" },
      { kind: "userAttribute", claim: "departamento", path: "metadata.departamento" },
      { kind: "fixedClaim", claim: "tenant", value: "mmlo" },
      { kind: "rename", from: "grants", to: "acessos" },
    ]);
    const tokens = await login(harness, clientId, user.asUser);
    const at = await verify(harness, tokens.access_token, clientId);

    expect(at).toEqual({
      iss: "https://auth.mmlo.app/t/mmlo",
      aud: clientId,
      sub: user.userId,
      iat: expect.any(Number),
      exp: expect.any(Number),
      jti: expect.any(String),
      scope: "openid profile email",
      gv: 2,
      access: {
        profiles: ["gerente"],
        scopes: ["pedidos:escrever", "pedidos:ler"],
        modifiers: ["pode_estornar"],
      },
      roles: ["gerente"],
      acessos: [
        {
          profile: "gerente",
          scopes: ["pedidos:escrever", "pedidos:ler"],
          modifiers: ["pode_estornar"],
          dimensions: { unidade: { id: "loja-sp", type: "loja", name: "Loja SP" } },
        },
        {
          profile: "gerente",
          scopes: ["pedidos:ler"],
          modifiers: [],
          dimensions: { unidade: { id: lojaRj, type: "loja", name: "Loja RJ" } },
        },
      ],
      profile: {
        email: "alice@mmlo.app",
        email_verified: true,
        name: "Alice Souza",
        picture: "https://cdn.mmlo.app/alice.png",
      },
      realm_access: { roles: ["gerente"] },
      resource_access: { [clientId]: { roles: ["gerente"] } },
      preferred_username: "alice@mmlo.app",
      email: "alice@mmlo.app",
      email_verified: true,
      unidades: ["gerente:loja-sp", `gerente:${lojaRj}`],
      departamento: "financeiro",
      tenant: "mmlo",
    });
    expect((at.exp as number) - (at.iat as number)).toBe(300);
  });
});
