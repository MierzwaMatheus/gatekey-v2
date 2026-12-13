import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";
import { modules } from "./test.setup";

const system = { type: "system" as const };

async function setup() {
  const t = convexTest(schema, modules);
  const tenantId = await t.mutation(internal.tenants.create, {
    actor: system,
    slug: "mmlo",
    name: "mmlo",
  });
  const clientId = await t.mutation(internal.clients.create, {
    actor: system,
    tenantId,
    name: "app",
    type: "public",
    redirectUris: ["https://app.mmlo.app/cb"],
  });
  await t.mutation(internal.accessSchema.set, {
    actor: system,
    clientId,
    profiles: [
      { key: "gerente", dimensions: [] },
      { key: "operador", dimensions: [] },
    ],
    permissions: [{ key: "relatorios" }],
    dimensions: [],
  });
  const mkUser = async (profile: string, permissions: string[] = []) => {
    const userId: Id<"users"> = await t.run((ctx) =>
      ctx.db.insert("users", { createdAt: Date.now() }),
    );
    await t.mutation(internal.grants.grant, {
      actor: system,
      clientId,
      userId,
      profile,
      permissions,
    });
    return userId;
  };
  const ana = await mkUser("gerente", ["relatorios"]);
  const beto = await mkUser("operador");
  const semGrant: Id<"users"> = await t.run((ctx) =>
    ctx.db.insert("users", { createdAt: Date.now() }),
  );
  return { t, tenantId, clientId, ana, beto, semGrant };
}

const base = { title: "Aviso", body: "Corpo do aviso" };

describe("notifications.create", () => {
  test("para todos com grant: grava, conta destinatários e audita com ator client", async () => {
    const { t, clientId } = await setup();
    const res = await t.mutation(internal.notifications.create, {
      actor: { type: "client", clientId },
      clientId,
      ...base,
      link: "https://app.mmlo.app/avisos/1",
      audience: { kind: "all" },
    });
    expect(res.recipientCount).toBe(2);
    const doc = await t.run((ctx) => ctx.db.get("notifications", res.notificationId));
    expect(doc).toMatchObject({
      clientId,
      title: "Aviso",
      body: "Corpo do aviso",
      link: "https://app.mmlo.app/avisos/1",
      audience: { kind: "all" },
    });
    expect(doc?.createdAt).toBeTypeOf("number");
    const audit = await t.run((ctx) => ctx.db.query("auditLog").collect());
    const row = audit.find((a) => a.action === "notification.created");
    expect(row?.actor).toEqual({ type: "client", clientId });
    expect(row?.clientId).toBe(clientId);
  });

  test("por userId: só quem tem grant no client", async () => {
    const { t, clientId, ana, semGrant } = await setup();
    const ok = await t.mutation(internal.notifications.create, {
      actor: system,
      clientId,
      ...base,
      audience: { kind: "users", userIds: [ana] },
    });
    expect(ok.recipientCount).toBe(1);
    await expect(
      t.mutation(internal.notifications.create, {
        actor: system,
        clientId,
        ...base,
        audience: { kind: "users", userIds: [ana, semGrant] },
      }),
    ).rejects.toThrow(/USER_WITHOUT_GRANT/);
  });

  test("por perfil ou permissão de grant", async () => {
    const { t, clientId } = await setup();
    const byProfile = await t.mutation(internal.notifications.create, {
      actor: system,
      clientId,
      ...base,
      audience: { kind: "grants", profiles: ["operador"], permissions: [] },
    });
    expect(byProfile.recipientCount).toBe(1);
    const byPermission = await t.mutation(internal.notifications.create, {
      actor: system,
      clientId,
      ...base,
      audience: { kind: "grants", profiles: [], permissions: ["relatorios"] },
    });
    expect(byPermission.recipientCount).toBe(1);
    await expect(
      t.mutation(internal.notifications.create, {
        actor: system,
        clientId,
        ...base,
        audience: { kind: "grants", profiles: ["fantasma"], permissions: [] },
      }),
    ).rejects.toThrow(/UNKNOWN_PROFILE/);
    await expect(
      t.mutation(internal.notifications.create, {
        actor: system,
        clientId,
        ...base,
        audience: { kind: "grants", profiles: [], permissions: ["fantasma"] },
      }),
    ).rejects.toThrow(/UNKNOWN_PERMISSION/);
    await expect(
      t.mutation(internal.notifications.create, {
        actor: system,
        clientId,
        ...base,
        audience: { kind: "grants", profiles: [], permissions: [] },
      }),
    ).rejects.toThrow(/INVALID_AUDIENCE/);
  });

  test("valida título, corpo e link", async () => {
    const { t, clientId } = await setup();
    const call = (over: Record<string, unknown>) =>
      t.mutation(internal.notifications.create, {
        actor: system,
        clientId,
        ...base,
        audience: { kind: "all" },
        ...over,
      } as never);
    await expect(call({ title: "  " })).rejects.toThrow(/INVALID_NOTIFICATION/);
    await expect(call({ title: "x".repeat(121) })).rejects.toThrow(/INVALID_NOTIFICATION/);
    await expect(call({ body: "" })).rejects.toThrow(/INVALID_NOTIFICATION/);
    await expect(call({ body: "x".repeat(2001) })).rejects.toThrow(/INVALID_NOTIFICATION/);
    await expect(call({ link: "javascript:alert(1)" })).rejects.toThrow(/INVALID_NOTIFICATION/);
    await expect(call({ link: "/\\evil.com" })).rejects.toThrow(/INVALID_NOTIFICATION/);
    await expect(call({ link: "//evil.com" })).rejects.toThrow(/INVALID_NOTIFICATION/);
    await expect(call({ link: "/foo\\bar" })).rejects.toThrow(/INVALID_NOTIFICATION/);
    await expect(call({ link: "/pedidos/1" })).resolves.toBeTruthy();
  });

  test("recusa client desativado", async () => {
    const { t, clientId } = await setup();
    await t.mutation(internal.clients.update, { actor: system, clientId, disabled: true });
    await expect(
      t.mutation(internal.notifications.create, {
        actor: system,
        clientId,
        ...base,
        audience: { kind: "all" },
      }),
    ).rejects.toThrow(/CLIENT_DISABLED/);
  });
});

describe("notificationReads", () => {
  test("a tabela guarda a leitura por usuário (índice para a T15)", async () => {
    const { t, clientId, ana } = await setup();
    const { notificationId } = await t.mutation(internal.notifications.create, {
      actor: system,
      clientId,
      ...base,
      audience: { kind: "all" },
    });
    await t.run(async (ctx) => {
      await ctx.db.insert("notificationReads", {
        notificationId,
        clientId,
        userId: ana,
        readAt: Date.now(),
      });
      const row = await ctx.db
        .query("notificationReads")
        .withIndex("by_user_notification", (q) =>
          q.eq("userId", ana).eq("notificationId", notificationId),
        )
        .unique();
      expect(row?.userId).toBe(ana);
    });
  });
});
