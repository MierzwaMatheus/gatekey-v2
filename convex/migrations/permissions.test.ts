// Migração de escopos e modificadores para permissões (plano-permissoes.md, decisão 6).
// Os documentos entram direto pelo ctx.db, no formato antigo.
import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import schema from "../schema";
import { modules } from "../test.setup";

const system = { type: "system" as const };

async function setup() {
  const t = convexTest(schema, modules);
  const tenantId = await t.mutation(internal.tenants.create, {
    actor: system,
    slug: "mmlo",
    name: "mmlo",
  });
  const newClient = (name: string) =>
    t.mutation(internal.clients.create, {
      actor: system,
      tenantId,
      name,
      type: "public",
      redirectUris: [`https://${name}.test/cb`],
    });
  const clientId = await newClient("vendas");
  const userId = await t.run((ctx) => ctx.db.insert("users", { createdAt: Date.now() }));
  return { t, tenantId, clientId, newClient, userId };
}

type Ctx = Awaited<ReturnType<typeof setup>>;

/** Schema antigo: escopo e modificador com a mesma key, requires, perfil sem modifiers. */
async function insertLegacySchema({ t, tenantId, clientId }: Ctx) {
  return await t.run((ctx) =>
    ctx.db.insert("accessSchemas", {
      tenantId,
      clientId,
      version: 3,
      dimensions: [],
      scopes: [
        { key: "pedidos:read", description: "Ler pedidos" },
        { key: "homologacao", description: "Escopo de homologação" },
      ],
      modifiers: [
        { key: "homologacao", description: "Modificador de homologação" },
        { key: "editor", description: "Edita", requires: "homologacao" },
      ],
      profiles: [
        { key: "admin", dimensions: [] },
        {
          key: "revisor",
          dimensions: [],
          modifiers: ["homologacao", "editor"],
          defaultScopes: ["pedidos:read"],
        },
      ],
    }),
  );
}

describe("migrations/permissions.run", () => {
  test("accessSchema: escopos e modificadores viram permissões, perfis convertidos", async () => {
    const c = await setup();
    const id = await insertLegacySchema(c);

    const report = await c.t.action(internal.migrations.permissions.run, {});
    expect(report.accessSchemas).toEqual({ converted: 1, skipped: 0, errors: [] });

    const doc = await c.t.run((ctx) => ctx.db.get(id));
    expect(doc).not.toHaveProperty("scopes");
    expect(doc).not.toHaveProperty("modifiers");
    expect(doc!.version).toBe(4);
    expect(doc!.permissions).toEqual([
      { key: "pedidos:read", description: "Ler pedidos" },
      // Mesma key nos dois: uma só, com a descrição do escopo.
      { key: "homologacao", description: "Escopo de homologação" },
      { key: "editor", description: "Edita", requires: "homologacao" },
    ]);
    // Perfil sem modifiers: aceita todas (lista ausente).
    expect(doc!.profiles[0]).toEqual({ key: "admin", dimensions: [] });
    // Perfil com modifiers: aceita os modificadores e os escopos (que antes valiam para todos).
    const revisor = doc!.profiles[1]!;
    expect(revisor).not.toHaveProperty("modifiers");
    expect(revisor).not.toHaveProperty("defaultScopes");
    expect(revisor.defaultPermissions).toEqual(["pedidos:read"]);
    expect([...revisor.permissions!].sort()).toEqual(["editor", "homologacao", "pedidos:read"]);
  });

  test("descrição do modificador entra quando o escopo de mesma key não tem", async () => {
    const c = await setup();
    const id = await c.t.run((ctx) =>
      ctx.db.insert("accessSchemas", {
        tenantId: c.tenantId,
        clientId: c.clientId,
        version: 1,
        dimensions: [],
        profiles: [{ key: "admin", dimensions: [] }],
        scopes: [{ key: "x" }],
        modifiers: [{ key: "x", description: "Do modificador" }],
      }),
    );
    await c.t.action(internal.migrations.permissions.run, {});
    const doc = await c.t.run((ctx) => ctx.db.get(id));
    expect(doc!.permissions).toEqual([{ key: "x", description: "Do modificador" }]);
  });

  test("schema que não passa na validação nova não é gravado e volta no relatório", async () => {
    const c = await setup();
    // Perfil aceita "gestor", que exige "editor", mas não aceita "editor".
    const id = await c.t.run((ctx) =>
      ctx.db.insert("accessSchemas", {
        tenantId: c.tenantId,
        clientId: c.clientId,
        version: 2,
        dimensions: [],
        profiles: [{ key: "chefe", dimensions: [], modifiers: ["gestor"] }],
        scopes: [],
        modifiers: [{ key: "editor" }, { key: "gestor", requires: "editor" }],
      }),
    );
    const report = await c.t.action(internal.migrations.permissions.run, {});
    expect(report.accessSchemas.converted).toBe(0);
    expect(report.accessSchemas.errors).toHaveLength(1);
    expect(report.accessSchemas.errors[0]!.id).toBe(id);
    expect(report.accessSchemas.errors[0]!.error).toContain("PROFILE_REQUIRES_NOT_ACCEPTED");

    const doc = await c.t.run((ctx) => ctx.db.get(id));
    expect(doc!.modifiers).toHaveLength(2);
    expect(doc).not.toHaveProperty("permissions");
    expect(doc!.version).toBe(2);
  });

  test("grants, convites, pedidos pendentes e notificações", async () => {
    const c = await setup();
    const { t, tenantId, clientId, userId } = c;
    const ids = await t.run(async (ctx) => {
      const grant = await ctx.db.insert("grants", {
        tenantId,
        clientId,
        userId,
        profile: "revisor",
        scopes: ["pedidos:read", "homologacao"],
        modifiers: ["homologacao", "editor"],
        dimensions: [],
      });
      const emptyGrant = await ctx.db.insert("grants", {
        tenantId,
        clientId,
        userId,
        profile: "admin",
        scopes: [],
        modifiers: [],
        dimensions: [],
      });
      const invite = await ctx.db.insert("invites", {
        tenantId,
        clientId,
        email: "a@b.com",
        profile: "revisor",
        scopes: ["pedidos:read"],
        modifiers: ["editor"],
        dimensions: [],
        tokenHash: "h",
        status: "accepted",
        expiresAt: 0,
      });
      const tenantInvite = await ctx.db.insert("tenantInvites", {
        tenantId,
        email: "a@b.com",
        tokenHash: "t",
        status: "pending",
        expiresAt: Date.now() + 1000,
      });
      const pending = await ctx.db.insert("pendingAppAccess", {
        tenantId,
        inviteId: tenantInvite,
        clientId,
        grants: [
          { profile: "revisor", scopes: ["a"], modifiers: ["a", "b"], dimensions: [] },
          { profile: "admin", permissions: ["z"], dimensions: [] },
        ],
      });
      const notification = await ctx.db.insert("notifications", {
        tenantId,
        clientId,
        title: "t",
        body: "b",
        audience: { kind: "grants", profiles: ["admin"], scopes: ["pedidos:read"] },
        createdAt: 0,
        createdBy: system,
      });
      const allNotification = await ctx.db.insert("notifications", {
        tenantId,
        clientId,
        title: "t",
        body: "b",
        audience: { kind: "all" },
        createdAt: 0,
        createdBy: system,
      });
      return { grant, emptyGrant, invite, pending, notification, allNotification };
    });

    const report = await t.action(internal.migrations.permissions.run, {});
    expect(report.grants).toEqual({ converted: 2, skipped: 0, errors: [] });
    expect(report.invites).toEqual({ converted: 1, skipped: 0, errors: [] });
    expect(report.pendingAppAccess).toEqual({ converted: 1, skipped: 0, errors: [] });
    expect(report.notifications).toEqual({ converted: 1, skipped: 1, errors: [] });

    const docs = await t.run(async (ctx) => ({
      grant: await ctx.db.get(ids.grant),
      emptyGrant: await ctx.db.get(ids.emptyGrant),
      invite: await ctx.db.get(ids.invite),
      pending: await ctx.db.get(ids.pending),
      notification: await ctx.db.get(ids.notification),
    }));
    expect(docs.grant).not.toHaveProperty("scopes");
    expect(docs.grant).not.toHaveProperty("modifiers");
    expect(docs.grant!.permissions).toEqual(["pedidos:read", "homologacao", "editor"]);
    expect(docs.emptyGrant!.permissions).toEqual([]);
    expect(docs.invite).not.toHaveProperty("scopes");
    expect(docs.invite!.permissions).toEqual(["pedidos:read", "editor"]);
    expect(docs.pending!.grants).toEqual([
      { profile: "revisor", permissions: ["a", "b"], dimensions: [] },
      { profile: "admin", permissions: ["z"], dimensions: [] },
    ]);
    expect(docs.notification!.audience).toEqual({
      kind: "grants",
      profiles: ["admin"],
      permissions: ["pedidos:read"],
    });
  });

  test("rodar de novo não muda nada", async () => {
    const c = await setup();
    const schemaId = await insertLegacySchema(c);
    await c.t.run((ctx) =>
      ctx.db.insert("grants", {
        tenantId: c.tenantId,
        clientId: c.clientId,
        userId: c.userId,
        profile: "admin",
        scopes: ["pedidos:read"],
        dimensions: [],
      }),
    );
    await c.t.action(internal.migrations.permissions.run, {});
    const before = await c.t.run((ctx) => ctx.db.get(schemaId));

    const again = await c.t.action(internal.migrations.permissions.run, {});
    expect(again.accessSchemas).toEqual({ converted: 0, skipped: 1, errors: [] });
    expect(again.grants).toEqual({ converted: 0, skipped: 1, errors: [] });
    const after = await c.t.run((ctx) => ctx.db.get(schemaId));
    expect(after).toEqual(before);
  });

  test("documento já no formato novo é pulado e não sobe versão", async () => {
    const c = await setup();
    const id = await c.t.run((ctx) =>
      ctx.db.insert("accessSchemas", {
        tenantId: c.tenantId,
        clientId: c.clientId,
        version: 7,
        dimensions: [],
        profiles: [{ key: "admin", dimensions: [] }],
        permissions: [{ key: "x" }],
      }),
    );
    const report = await c.t.action(internal.migrations.permissions.run, {});
    expect(report.accessSchemas).toEqual({ converted: 0, skipped: 1, errors: [] });
    expect((await c.t.run((ctx) => ctx.db.get(id)))!.version).toBe(7);
  });

  test("dryRun só conta, sem gravar", async () => {
    const c = await setup();
    const id = await insertLegacySchema(c);
    const grantId = await c.t.run((ctx) =>
      ctx.db.insert("grants", {
        tenantId: c.tenantId,
        clientId: c.clientId,
        userId: c.userId,
        profile: "admin",
        scopes: ["pedidos:read"],
        dimensions: [],
      }),
    );
    const report = await c.t.action(internal.migrations.permissions.run, { dryRun: true });
    expect(report.dryRun).toBe(true);
    expect(report.accessSchemas).toEqual({ converted: 1, skipped: 0, errors: [] });
    expect(report.grants).toEqual({ converted: 1, skipped: 0, errors: [] });

    const doc = await c.t.run((ctx) => ctx.db.get(id));
    expect(doc!.scopes).toHaveLength(2);
    expect(doc).not.toHaveProperty("permissions");
    expect(await c.t.run((ctx) => ctx.db.get(grantId))).toHaveProperty("scopes");
  });

  test("percorre em lotes: mais documentos que o tamanho do lote", async () => {
    const c = await setup();
    const clients: Id<"clients">[] = [c.clientId];
    for (let i = 0; i < 4; i++) clients.push(await c.newClient(`app${i}`));
    await c.t.run(async (ctx) => {
      for (const clientId of clients) {
        await ctx.db.insert("grants", {
          tenantId: c.tenantId,
          clientId,
          userId: c.userId,
          profile: "admin",
          modifiers: ["m"],
          dimensions: [],
        });
      }
    });
    const report = await c.t.action(internal.migrations.permissions.run, { batchSize: 2 });
    expect(report.grants).toEqual({ converted: 5, skipped: 0, errors: [] });
    const grants = await c.t.run((ctx) => ctx.db.query("grants").collect());
    expect(grants.every((g) => g.permissions?.[0] === "m" && !("modifiers" in g))).toBe(true);
  });

  test("migra público de announcements com scopes legado para permissions", async () => {
    const c = await setup();
    const annId = await c.t.run((ctx) =>
      ctx.db.insert("announcements", {
        tenantId: c.tenantId,
        clientId: c.clientId,
        title: "Novidade legada",
        description: "Texto",
        imageStorageIds: [],
        audience: { kind: "grants", profiles: ["admin"], scopes: ["pedidos:read"] },
        expiresAt: Date.now() + 86_400_000,
        createdAt: Date.now(),
        createdBy: { type: "system" },
      }),
    );

    const report = await c.t.action(internal.migrations.permissions.run, {});
    expect(report.announcements).toEqual({ converted: 1, skipped: 0, errors: [] });

    const doc = await c.t.run((ctx) => ctx.db.get(annId));
    expect(doc!.audience).toEqual({
      kind: "grants",
      profiles: ["admin"],
      permissions: ["pedidos:read"],
    });
    expect("scopes" in doc!.audience).toBe(false);

    const again = await c.t.action(internal.migrations.permissions.run, {});
    expect(again.announcements).toEqual({ converted: 0, skipped: 1, errors: [] });
  });
});
