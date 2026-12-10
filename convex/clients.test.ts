import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import { internal } from "./_generated/api";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const system = { type: "system" as const };

async function setup() {
  const t = convexTest(schema, modules);
  const tenantId = await t.mutation(internal.tenants.create, {
    actor: system,
    slug: "mmlo",
    name: "mmlo",
  });
  return { t, tenantId };
}

const spa = {
  clientId: "tucano-web",
  name: "Tucano",
  type: "public" as const,
  redirectUris: ["https://tucano.mmlo.com.br/callback"],
};

describe("clients.create", () => {
  test("cria SPA pública com padrões", async () => {
    const { t, tenantId } = await setup();
    const id = await t.mutation(internal.clients.create, { actor: system, tenantId, ...spa });
    const client = await t.query(internal.clients.getByClientId, { clientId: "tucano-web" });
    expect(client?._id).toBe(id);
    expect(client).toMatchObject({
      tenantId,
      type: "public",
      signupMode: "invite",
      userPrefsMode: "shared",
      mappers: [],
      postLogoutRedirectUris: [],
      disabled: false,
    });
    expect(client?.secretHash).toBeUndefined();
  });

  test("aceita redirect loopback 127.0.0.1 e [::1] em http", async () => {
    const { t, tenantId } = await setup();
    await t.mutation(internal.clients.create, {
      actor: system,
      tenantId,
      ...spa,
      redirectUris: ["http://127.0.0.1/callback", "http://[::1]:8765/cb"],
    });
  });

  test.each([
    "http://tucano.mmlo.com.br/callback",
    "http://localhost:3000/cb",
    "https://tucano.mmlo.com.br/cb#frag",
    "javascript:alert(1)",
    "/relativo",
    "tucano://callback",
  ])("recusa redirect %s", async (uri) => {
    const { t, tenantId } = await setup();
    await expect(
      t.mutation(internal.clients.create, {
        actor: system,
        tenantId,
        ...spa,
        redirectUris: [uri],
      }),
    ).rejects.toThrow(/INVALID_REDIRECT_URI/);
  });

  test("exige ao menos um redirect", async () => {
    const { t, tenantId } = await setup();
    await expect(
      t.mutation(internal.clients.create, { actor: system, tenantId, ...spa, redirectUris: [] }),
    ).rejects.toThrow(/INVALID_REDIRECT_URI/);
  });

  test("clientId é único no GateKey inteiro", async () => {
    const { t, tenantId } = await setup();
    const other = await t.mutation(internal.tenants.create, {
      actor: system,
      slug: "outro",
      name: "outro",
    });
    await t.mutation(internal.clients.create, { actor: system, tenantId, ...spa });
    await expect(
      t.mutation(internal.clients.create, { actor: system, tenantId: other, ...spa }),
    ).rejects.toThrow(/CLIENT_ID_TAKEN/);
  });

  test("recusa clientId fora do formato", async () => {
    const { t, tenantId } = await setup();
    await expect(
      t.mutation(internal.clients.create, { actor: system, tenantId, ...spa, clientId: "Tu cano" }),
    ).rejects.toThrow(/INVALID_CLIENT_ID/);
  });

  test("confidencial exige secretHash e pública recusa", async () => {
    const { t, tenantId } = await setup();
    await expect(
      t.mutation(internal.clients.create, {
        actor: system,
        tenantId,
        ...spa,
        type: "confidential",
      }),
    ).rejects.toThrow(/SECRET_REQUIRED/);
    await expect(
      t.mutation(internal.clients.create, { actor: system, tenantId, ...spa, secretHash: "x" }),
    ).rejects.toThrow(/SECRET_NOT_ALLOWED/);
    await t.mutation(internal.clients.create, {
      actor: system,
      tenantId,
      ...spa,
      type: "confidential",
      secretHash: "abc",
    });
  });

  test("defaultProfile só vale com signupMode open", async () => {
    const { t, tenantId } = await setup();
    await expect(
      t.mutation(internal.clients.create, {
        actor: system,
        tenantId,
        ...spa,
        defaultProfile: "leitor",
      }),
    ).rejects.toThrow(/INVALID_DEFAULT_PROFILE/);
    await t.mutation(internal.clients.create, {
      actor: system,
      tenantId,
      ...spa,
      signupMode: "open",
      defaultProfile: "leitor",
    });
  });

  test("valida a sessão do client contra a do tenant", async () => {
    const { t, tenantId } = await setup();
    await expect(
      t.mutation(internal.clients.create, {
        actor: system,
        tenantId,
        ...spa,
        session: { refreshIdleSec: 60 * 24 * 3600 },
      }),
    ).rejects.toThrow(/INVALID_SESSION_CONFIG/);
  });

  test.each(["gv", "iss", "aud", "sub", "exp"])(
    "recusa mapper que mexe na claim intocável %s",
    async (claim) => {
      const { t, tenantId } = await setup();
      await expect(
        t.mutation(internal.clients.create, {
          actor: system,
          tenantId,
          ...spa,
          mappers: [{ kind: "fixedClaim", claim, value: 1 }],
        }),
      ).rejects.toThrow(/RESERVED_CLAIM/);
      await expect(
        t.mutation(internal.clients.create, {
          actor: system,
          tenantId,
          ...spa,
          mappers: [{ kind: "rename", from: claim, to: "x" }],
        }),
      ).rejects.toThrow(/RESERVED_CLAIM/);
    },
  );

  test("guarda mappers declarativos válidos", async () => {
    const { t, tenantId } = await setup();
    const mappers = [
      { kind: "preset" as const, preset: "keycloak" as const },
      { kind: "block" as const, block: "roles" as const, enabled: false },
      { kind: "userAttribute" as const, claim: "empresa", path: "empresa.nome" },
    ];
    await t.mutation(internal.clients.create, { actor: system, tenantId, ...spa, mappers });
    const client = await t.query(internal.clients.getByClientId, { clientId: spa.clientId });
    expect(client?.mappers).toEqual(mappers);
  });

  test("registra no audit log sem o secret", async () => {
    const { t, tenantId } = await setup();
    const id = await t.mutation(internal.clients.create, {
      actor: system,
      tenantId,
      ...spa,
      type: "confidential",
      secretHash: "hash-secreto",
    });
    const [entry] = await t.query(internal.audit.listByClient, { clientId: id });
    expect(entry).toMatchObject({ action: "client.created", tenantId, clientId: id });
    expect(JSON.stringify(entry)).not.toContain("hash-secreto");
  });
});

describe("clients.effectiveSession", () => {
  test("combina o padrão do tenant com a sobrescrita do client", async () => {
    const { t, tenantId } = await setup();
    const id = await t.mutation(internal.clients.create, {
      actor: system,
      tenantId,
      ...spa,
      session: { accessTokenTtlSec: 60 },
    });
    const s = await t.query(internal.clients.effectiveSession, { clientId: id });
    expect(s.accessTokenTtlSec).toBe(60);
    expect(s.refreshMaxSec).toBe(30 * 24 * 3600);
  });
});
