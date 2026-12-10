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
  name: "Tucano",
  type: "public" as const,
  redirectUris: ["https://tucano.mmlo.com.br/callback"],
};

const conf = { ...spa, type: "confidential" as const, secretHash: "h" };

describe("clients.managementScopes", () => {
  test("nasce sem permissão de gestão e aceita escopos conhecidos", async () => {
    const { t, tenantId } = await setup();
    const id = await t.mutation(internal.clients.create, { actor: system, tenantId, ...conf });
    expect((await t.run((ctx) => ctx.db.get("clients", id)))?.managementScopes).toEqual([]);
    const id2 = await t.mutation(internal.clients.create, {
      actor: system,
      tenantId,
      ...conf,
      managementScopes: ["entities:read", "grants:write", "entities:read"],
    });
    expect((await t.run((ctx) => ctx.db.get("clients", id2)))?.managementScopes).toEqual([
      "entities:read",
      "grants:write",
    ]);
  });

  test("recusa escopo fora da Management API", async () => {
    const { t, tenantId } = await setup();
    await expect(
      t.mutation(internal.clients.create, {
        actor: system,
        tenantId,
        ...conf,
        managementScopes: ["clients:write"],
      }),
    ).rejects.toThrow();
  });

  test("update troca os escopos e grava no audit log", async () => {
    const { t, tenantId } = await setup();
    const id = await t.mutation(internal.clients.create, { actor: system, tenantId, ...conf });
    await t.mutation(internal.clients.update, {
      actor: system,
      clientId: id,
      managementScopes: ["invites:write"],
    });
    expect((await t.run((ctx) => ctx.db.get("clients", id)))?.managementScopes).toEqual([
      "invites:write",
    ]);
    await expect(
      t.mutation(internal.clients.update, {
        actor: system,
        clientId: id,
        managementScopes: ["access_schema:write"],
      }),
    ).rejects.toThrow();
  });

  test("client público não recebe escopos de gestão", async () => {
    const { t, tenantId } = await setup();
    await expect(
      t.mutation(internal.clients.create, {
        actor: system,
        tenantId,
        ...spa,
        managementScopes: ["entities:read"],
      }),
    ).rejects.toThrow();
  });
});

describe("clients.create", () => {
  test("cria SPA pública com padrões", async () => {
    const { t, tenantId } = await setup();
    const id = await t.mutation(internal.clients.create, { actor: system, tenantId, ...spa });
    const client = await t.run((ctx) => ctx.db.get("clients", id));
    expect(client?.name).toBe("Tucano");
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

  test("gera clientId gk_ + 20 base62, único, com o nome só como rótulo", async () => {
    const { t, tenantId } = await setup();
    const other = await t.mutation(internal.tenants.create, {
      actor: system,
      slug: "outro",
      name: "outro",
    });
    const a = await t.mutation(internal.clients.create, { actor: system, tenantId, ...spa });
    const b = await t.mutation(internal.clients.create, { actor: system, tenantId: other, ...spa });
    const [ca, cb] = await t.run(async (ctx) => [
      await ctx.db.get("clients", a),
      await ctx.db.get("clients", b),
    ]);
    expect(ca?.clientId).toMatch(/^gk_[0-9A-Za-z]{20}$/);
    expect(cb?.clientId).toMatch(/^gk_[0-9A-Za-z]{20}$/);
    expect(ca?.clientId).not.toBe(cb?.clientId);
    expect(ca?.name).toBe(cb?.name);
    const found = await t.query(internal.clients.getByClientId, { clientId: ca!.clientId });
    expect(found?._id).toBe(a);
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

  test.each(["gv", "iss", "aud", "sub", "exp", "iat", "jti"])(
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
      { kind: "userAttribute" as const, claim: "empresa", path: "metadata.empresa.nome" },
    ];
    const id = await t.mutation(internal.clients.create, {
      actor: system,
      tenantId,
      ...spa,
      mappers,
    });
    const client = await t.run((ctx) => ctx.db.get("clients", id));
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

describe("clients: ID público legível", () => {
  test("usa o ID informado e recusa repetido, mesmo em outro tenant", async () => {
    const { t, tenantId } = await setup();
    const id = await t.mutation(internal.clients.create, {
      actor: system,
      tenantId,
      ...spa,
      publicId: "tucano",
    });
    expect((await t.run((ctx) => ctx.db.get("clients", id)))?.clientId).toBe("tucano");
    const other = await t.mutation(internal.tenants.create, {
      actor: system,
      slug: "outro",
      name: "outro",
    });
    await expect(
      t.mutation(internal.clients.create, {
        actor: system,
        tenantId: other,
        ...spa,
        publicId: "tucano",
      }),
    ).rejects.toThrow(/CLIENT_ID_TAKEN/);
  });

  test("recusa ID fora do formato", async () => {
    const { t, tenantId } = await setup();
    await expect(
      t.mutation(internal.clients.create, { actor: system, tenantId, ...spa, publicId: "Tu Cano" }),
    ).rejects.toThrow(/INVALID_CLIENT_ID/);
  });

  test("update troca o ID, confere repetido e grava no audit log", async () => {
    const { t, tenantId } = await setup();
    const a = await t.mutation(internal.clients.create, { actor: system, tenantId, ...spa });
    await t.mutation(internal.clients.create, {
      actor: system,
      tenantId,
      ...spa,
      publicId: "ocupado",
    });
    await expect(
      t.mutation(internal.clients.update, { actor: system, clientId: a, publicId: "ocupado" }),
    ).rejects.toThrow(/CLIENT_ID_TAKEN/);
    await t.mutation(internal.clients.update, { actor: system, clientId: a, publicId: "myshort" });
    expect((await t.run((ctx) => ctx.db.get("clients", a)))?.clientId).toBe("myshort");
    const audit = await t.run((ctx) =>
      ctx.db
        .query("auditLog")
        .filter((q) => q.eq(q.field("action"), "client.updated"))
        .collect(),
    );
    expect(JSON.stringify(audit.at(-1)?.details)).toContain("myshort");
  });
});

describe("clients: origens web (CORS) na edição", () => {
  test("update troca as origens e recusa origem inválida", async () => {
    const { t, tenantId } = await setup();
    const id = await t.mutation(internal.clients.create, {
      actor: system,
      tenantId,
      ...spa,
      publicId: "tucano",
    });
    await t.mutation(internal.clients.update, { actor: system, clientId: id, webOrigins: ["+"] });
    const doc = await t.query(internal.clients.getById, { clientId: id });
    expect(doc!.webOrigins).toEqual(["+"]);
    await expect(
      t.mutation(internal.clients.update, {
        actor: system,
        clientId: id,
        webOrigins: ["nao é url"],
      }),
    ).rejects.toThrow();
  });
});
