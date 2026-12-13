// Acesso em lote por app: soma uma configuração a várias pessoas (usuários e
// convidados) e revoga vários grants de uma vez. Tudo ou nada.
import { describe, expect, test } from "vitest";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { createAuthTest } from "../tests/auth/setup";

const system = { type: "system" as const };

const accessSchema = {
  profiles: [
    { key: "root", dimensions: [], atLeastOne: true },
    { key: "gerente", dimensions: ["regional"], permissions: ["homologa", "exporta"] },
  ],
  permissions: [{ key: "pedidos:read" }, { key: "homologa" }, { key: "exporta" }],
  dimensions: [{ key: "regional", entityType: "regional" }],
};

async function setup() {
  const t = createAuthTest().root;
  const tenantId = await t.mutation(internal.tenants.create, {
    actor: system,
    slug: "mmlo",
    name: "mmlo",
  });
  await t.mutation(internal.entities.createType, {
    actor: system,
    tenantId,
    key: "regional",
    name: "Regional",
  });
  const entity = (name: string) =>
    t.mutation(internal.entities.create, { actor: system, tenantId, type: "regional", name });
  const sul = await entity("Sul");
  const norte = await entity("Norte");
  const clientId = await t.mutation(internal.clients.create, {
    actor: system,
    tenantId,
    name: "Vendas",
    type: "public",
    redirectUris: ["https://vendas.test/cb"],
  });
  await t.mutation(internal.accessSchema.set, { actor: system, clientId, ...accessSchema });

  const member = async () => {
    const userId = await t.run((ctx) => ctx.db.insert("users", { createdAt: Date.now() }));
    await t.run((ctx) => ctx.db.insert("tenantMembers", { tenantId, userId, role: "member" }));
    return userId;
  };
  const owner = await member();
  await t.mutation(internal.grants.grant, {
    actor: system,
    clientId,
    userId: owner,
    profile: "root",
  });
  const invite = async (email: string) =>
    (
      await t.mutation(internal.tenantInvites.create, {
        actor: system,
        tenantId,
        email,
        tokenHash: `hash-${email}`,
      })
    ).inviteId;
  return { t, tenantId, clientId, sul, norte, owner, member, invite };
}

type Ctx = Awaited<ReturnType<typeof setup>>;
const gerente = (entityId: Id<"entities">, permissions: string[] = []) => ({
  profile: "gerente",
  permissions,
  dimensions: [{ dimension: "regional", entityId }],
});
const grantsOf = (c: Ctx, userId: Id<"users">) =>
  c.t.query(internal.grants.listForUserClient, { userId, clientId: c.clientId });

describe("bulkAccess.applyAdd", () => {
  test("soma o grant a várias pessoas, com ajuste por linha, e marca a auditoria do lote", async () => {
    const c = await setup();
    const ana = await c.member();
    const bia = await c.member();
    await c.t.mutation(internal.grants.grant, {
      actor: system,
      clientId: c.clientId,
      userId: ana,
      ...gerente(c.norte),
    });
    const { batchId, applied } = await c.t.mutation(internal.bulkAccess.applyAdd, {
      actor: system,
      clientId: c.clientId,
      lines: [
        { target: { userId: ana }, grant: gerente(c.sul, ["homologa"]) },
        { target: { userId: bia }, grant: gerente(c.sul, ["exporta"]) },
      ],
    });
    expect(applied).toBe(2);
    expect(await grantsOf(c, ana)).toHaveLength(2);
    expect((await grantsOf(c, bia))[0]).toMatchObject({ permissions: ["exporta"] });
    const audit = await c.t.run((ctx) => ctx.db.query("auditLog").collect());
    const bulk = audit.filter(
      (e) => e.action === "grant.created" && e.details?.batchId === batchId,
    );
    expect(bulk).toHaveLength(2);
  });

  test("replace troca os grants da pessoa pelo novo", async () => {
    const c = await setup();
    const ana = await c.member();
    await c.t.mutation(internal.grants.grant, {
      actor: system,
      clientId: c.clientId,
      userId: ana,
      profile: "root",
    });
    await c.t.mutation(internal.bulkAccess.applyAdd, {
      actor: system,
      clientId: c.clientId,
      lines: [{ target: { userId: ana }, grant: gerente(c.sul), mode: "replace" }],
    });
    expect((await grantsOf(c, ana)).map((g) => g.profile)).toEqual(["gerente"]);
  });

  test("convidado recebe o acesso guardado no convite", async () => {
    const c = await setup();
    const inviteId = await c.invite("leo@mmlo.app");
    await c.t.mutation(internal.bulkAccess.applyAdd, {
      actor: system,
      clientId: c.clientId,
      lines: [{ target: { inviteId }, grant: gerente(c.sul) }],
    });
    const rows = await c.t.run((ctx) => ctx.db.query("pendingAppAccess").collect());
    expect(rows).toHaveLength(1);
    expect(rows[0]!.grants[0]).toMatchObject({ profile: "gerente" });
  });

  test("tudo ou nada: uma linha inválida desfaz as outras", async () => {
    const c = await setup();
    const ana = await c.member();
    const bia = await c.member();
    await expect(
      c.t.mutation(internal.bulkAccess.applyAdd, {
        actor: system,
        clientId: c.clientId,
        lines: [
          { target: { userId: ana }, grant: gerente(c.sul) },
          { target: { userId: bia }, grant: { profile: "nao_existe" } },
        ],
      }),
    ).rejects.toThrow(/BULK_LINE/);
    expect(await grantsOf(c, ana)).toHaveLength(0);
  });

  test("recusa mais de 200 pessoas e pessoa repetida", async () => {
    const c = await setup();
    const ana = await c.member();
    const lines = Array.from({ length: 201 }, () => ({
      target: { userId: ana },
      grant: gerente(c.sul),
    }));
    await expect(
      c.t.mutation(internal.bulkAccess.applyAdd, { actor: system, clientId: c.clientId, lines }),
    ).rejects.toThrow(/BULK_LIMIT/);
    await expect(
      c.t.mutation(internal.bulkAccess.applyAdd, {
        actor: system,
        clientId: c.clientId,
        lines: lines.slice(0, 2),
      }),
    ).rejects.toThrow(/BULK_REPEATED/);
  });

  test("pessoa de fora do tenant é recusada", async () => {
    const c = await setup();
    const estranho = await c.t.run((ctx) => ctx.db.insert("users", { createdAt: Date.now() }));
    await expect(
      c.t.mutation(internal.bulkAccess.applyAdd, {
        actor: system,
        clientId: c.clientId,
        lines: [{ target: { userId: estranho }, grant: gerente(c.sul) }],
      }),
    ).rejects.toThrow(/BULK_LINE/);
  });
});

describe("bulkAccess.previewAdd", () => {
  test("aponta conflito, duplicado, suspenso e linha inválida sem gravar nada", async () => {
    const c = await setup();
    const ana = await c.member();
    const bia = await c.member();
    const caio = await c.member();
    await c.t.mutation(internal.grants.grant, {
      actor: system,
      clientId: c.clientId,
      userId: ana,
      ...gerente(c.sul),
    });
    await c.t.mutation(internal.grants.grant, {
      actor: system,
      clientId: c.clientId,
      userId: caio,
      ...gerente(c.norte),
    });
    await c.t.mutation(internal.suspension.suspend, {
      actor: system,
      clientId: c.clientId,
      userId: caio,
    });
    const res = await c.t.query(internal.bulkAccess.previewAdd, {
      clientId: c.clientId,
      lines: [
        { target: { userId: ana }, grant: gerente(c.sul) },
        { target: { userId: c.owner }, grant: gerente(c.sul) },
        { target: { userId: c.owner }, grant: gerente(c.sul), mode: "replace" },
        { target: { userId: caio }, grant: gerente(c.sul) },
        { target: { userId: bia }, grant: { profile: "nao_existe" } },
        { target: { userId: bia }, grant: gerente(c.norte) },
      ],
    });
    expect(res.map((r) => r.status)).toEqual([
      "duplicate",
      "exclusive_conflict",
      "invalid",
      "suspended",
      "invalid",
      "ok",
    ]);
    // Substituir o único root deixaria o app sem root.
    expect(res[2]!.code).toBe("LAST_HOLDER");
    expect(res[4]!.code).toBe("UNKNOWN_PROFILE");
    expect(await grantsOf(c, bia)).toHaveLength(0);
  });
});

describe("bulkAccess.listAppAccess", () => {
  test("uma linha por grant, com usuários e convidados", async () => {
    const c = await setup();
    const ana = await c.member();
    await c.t.mutation(internal.grants.grant, {
      actor: system,
      clientId: c.clientId,
      userId: ana,
      ...gerente(c.sul),
    });
    await c.t.mutation(internal.grants.grant, {
      actor: system,
      clientId: c.clientId,
      userId: ana,
      ...gerente(c.norte),
    });
    const inviteId = await c.invite("leo@mmlo.app");
    await c.t.mutation(internal.tenantInvites.setPendingAccess, {
      actor: system,
      inviteId,
      clientId: c.clientId,
      grants: [gerente(c.sul)],
    });
    const rows = await c.t.query(internal.bulkAccess.listAppAccess, { clientId: c.clientId });
    expect(rows.filter((r) => r.kind === "user")).toHaveLength(3);
    const inv = rows.find((r) => r.kind === "invite");
    expect(inv).toMatchObject({ email: "leo@mmlo.app", profile: "gerente", permissions: [] });
  });

  test("lê grant legado (scopes/modifiers) expondo permissions", async () => {
    const c = await setup();
    const bia = await c.member();
    await c.t.run((ctx) =>
      ctx.db.insert("grants", {
        tenantId: c.tenantId,
        clientId: c.clientId,
        userId: bia,
        profile: "gerente",
        scopes: ["pedidos:read"],
        modifiers: ["homologa"],
        dimensions: [{ dimension: "regional", entityId: c.sul }],
      }),
    );
    const rows = await c.t.query(internal.bulkAccess.listAppAccess, { clientId: c.clientId });
    const biaRow = rows.find((r) => r.kind === "user" && r.userId === bia);
    expect(biaRow?.permissions).toEqual(["homologa", "pedidos:read"]);
  });
});

describe("bulkAccess.applyRevoke", () => {
  test("tira só os grants marcados; quem fica sem nenhum perde o acesso", async () => {
    const c = await setup();
    const ana = await c.member();
    const bia = await c.member();
    const a1 = await c.t.mutation(internal.grants.grant, {
      actor: system,
      clientId: c.clientId,
      userId: ana,
      ...gerente(c.sul),
    });
    await c.t.mutation(internal.grants.grant, {
      actor: system,
      clientId: c.clientId,
      userId: ana,
      ...gerente(c.norte),
    });
    const b1 = await c.t.mutation(internal.grants.grant, {
      actor: system,
      clientId: c.clientId,
      userId: bia,
      ...gerente(c.sul),
    });
    const preview = await c.t.query(internal.bulkAccess.previewRevoke, {
      clientId: c.clientId,
      items: [{ grantId: a1 }, { grantId: b1 }],
    });
    expect(preview.people).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ removes: 1, remaining: 1, losesAll: false }),
        expect.objectContaining({ removes: 1, remaining: 0, losesAll: true }),
      ]),
    );
    expect(preview.errors).toEqual([]);

    await c.t.mutation(internal.bulkAccess.applyRevoke, {
      actor: system,
      clientId: c.clientId,
      items: [{ grantId: a1 }, { grantId: b1 }],
    });
    expect(await grantsOf(c, ana)).toHaveLength(1);
    expect(await grantsOf(c, bia)).toHaveLength(0);
    const access = await c.t.run((ctx) =>
      ctx.db
        .query("clientAccess")
        .withIndex("by_user_client", (q) => q.eq("userId", bia).eq("clientId", c.clientId))
        .unique(),
    );
    expect(access?.status).toBe("approved");
  });

  test("não deixa o app sem root, e o preview avisa antes", async () => {
    const c = await setup();
    const [rootGrant] = await grantsOf(c, c.owner);
    const preview = await c.t.query(internal.bulkAccess.previewRevoke, {
      clientId: c.clientId,
      items: [{ grantId: rootGrant!._id }],
    });
    expect(preview.errors).toEqual([expect.objectContaining({ item: 0, code: "LAST_HOLDER" })]);
    await expect(
      c.t.mutation(internal.bulkAccess.applyRevoke, {
        actor: system,
        clientId: c.clientId,
        items: [{ grantId: rootGrant!._id }],
      }),
    ).rejects.toThrow(/LAST_HOLDER/);
    expect(await grantsOf(c, c.owner)).toHaveLength(1);
  });

  test("revoga um acesso guardado de convidado", async () => {
    const c = await setup();
    const inviteId = await c.invite("leo@mmlo.app");
    await c.t.mutation(internal.tenantInvites.setPendingAccess, {
      actor: system,
      inviteId,
      clientId: c.clientId,
      grants: [gerente(c.sul), gerente(c.norte)],
    });
    const rows = await c.t.query(internal.bulkAccess.listAppAccess, { clientId: c.clientId });
    const sulRow = rows.find((r) => r.kind === "invite" && r.dimensions[0]?.entityId === c.sul);
    if (sulRow?.kind !== "invite") throw new Error("sem linha");
    await c.t.mutation(internal.bulkAccess.applyRevoke, {
      actor: system,
      clientId: c.clientId,
      items: [{ inviteId, grantKey: sulRow.grantKey }],
    });
    const pending = await c.t.run((ctx) => ctx.db.query("pendingAppAccess").collect());
    expect(pending[0]!.grants).toHaveLength(1);
    expect(pending[0]!.grants[0]!.dimensions[0]!.entityId).toBe(c.norte);
  });

  test("grant de outro app é recusado", async () => {
    const c = await setup();
    const other = await c.t.mutation(internal.clients.create, {
      actor: system,
      tenantId: c.tenantId,
      name: "Outro",
      type: "public",
      redirectUris: ["https://outro.test/cb"],
    });
    await c.t.mutation(internal.accessSchema.set, {
      actor: system,
      clientId: other,
      ...accessSchema,
    });
    const g = await c.t.mutation(internal.grants.grant, {
      actor: system,
      clientId: other,
      userId: c.owner,
      profile: "root",
    });
    await expect(
      c.t.mutation(internal.bulkAccess.applyRevoke, {
        actor: system,
        clientId: c.clientId,
        items: [{ grantId: g }],
      }),
    ).rejects.toThrow(/BULK_LINE/);
  });
});
