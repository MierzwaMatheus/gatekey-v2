import { describe, expect, test } from "vitest";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import {
  createSdkEnv,
  createSecondApp,
  grantTo,
  mkUser,
  userAccessToken,
} from "../../tests/sdk/setup";

const SYSTEM = { type: "system" as const };
type Audience =
  | { kind: "all" }
  | { kind: "users"; userIds: Id<"users">[] }
  | { kind: "grants"; profiles: string[]; permissions: string[] };

async function env() {
  const e = await createSdkEnv();
  const appB = await createSecondApp(e.harness, e.app);
  const ana = await mkUser(e.harness); // gerente + relatorios no A
  const beto = await mkUser(e.harness); // operador no A
  await grantTo(e.harness, e.app.clientDocId, ana, "gerente", ["relatorios"]);
  await grantTo(e.harness, e.app.clientDocId, beto, "operador");
  await grantTo(e.harness, appB.clientDocId, ana, "gerente");
  const notify = (clientId: Id<"clients">, title: string, audience: Audience) =>
    e.harness.root.mutation(internal.notifications.create, {
      actor: SYSTEM,
      clientId,
      title,
      body: "corpo",
      audience,
    });
  const tokenOf = async (userId: Id<"users">, app = e.app) =>
    await userAccessToken(e.harness, app, userId);
  const list = async (token: string) =>
    await e.harness.client.query(api.sdk.notifications.list, { token });
  return { ...e, appB, ana, beto, notify, tokenOf, list };
}

const titles = (r: { items: { title: string }[] }) => r.items.map((i) => i.title).sort();

describe("sdk.notifications: público por client e por grant", () => {
  test("só vê as do client do token", async () => {
    const { app, appB, ana, notify, tokenOf, list } = await env();
    await notify(app.clientDocId, "do A", { kind: "all" });
    await notify(appB.clientDocId, "do B", { kind: "all" });
    expect(titles(await list(await tokenOf(ana)))).toEqual(["do A"]);
    expect(titles(await list(await tokenOf(ana, appB)))).toEqual(["do B"]);
  });

  test("por perfil, por permissão e por usuário", async () => {
    const { app, ana, beto, notify, tokenOf, list } = await env();
    await notify(app.clientDocId, "gerentes", {
      kind: "grants",
      profiles: ["gerente"],
      permissions: [],
    });
    await notify(app.clientDocId, "relatorios", {
      kind: "grants",
      profiles: [],
      permissions: ["relatorios"],
    });
    await notify(app.clientDocId, "operadores", {
      kind: "grants",
      profiles: ["operador"],
      permissions: [],
    });
    await notify(app.clientDocId, "so beto", { kind: "users", userIds: [beto] });
    expect(titles(await list(await tokenOf(ana)))).toEqual(["gerentes", "relatorios"]);
    expect(titles(await list(await tokenOf(beto)))).toEqual(["operadores", "so beto"]);
  });

  test("quem ganha grant depois também vê (público resolvido na leitura)", async () => {
    const { harness, app, notify, tokenOf, list } = await env();
    await notify(app.clientDocId, "lojistas", {
      kind: "grants",
      profiles: ["gerente"],
      permissions: [],
    });
    const caio = await mkUser(harness);
    await grantTo(harness, app.clientDocId, caio, "gerente");
    expect(titles(await list(await tokenOf(caio)))).toEqual(["lojistas"]);
  });
});

describe("sdk.notifications: lida e não lida", () => {
  test("contador, marcar como lida, desmarcar e marcar todas", async () => {
    const { harness, app, ana, notify, tokenOf, list } = await env();
    await notify(app.clientDocId, "um", { kind: "all" });
    await notify(app.clientDocId, "dois", { kind: "all" });
    const token = await tokenOf(ana);
    let res = await list(token);
    expect(res.unreadCount).toBe(2);
    expect(await harness.client.query(api.sdk.notifications.unreadCount, { token })).toBe(2);

    const first = res.items[0]!;
    await harness.client.mutation(api.sdk.notifications.markRead, {
      token,
      notificationId: first._id,
    });
    res = await list(token);
    expect(res.unreadCount).toBe(1);
    expect(res.items.find((i) => i._id === first._id)?.isRead).toBe(true);

    await harness.client.mutation(api.sdk.notifications.markRead, {
      token,
      notificationId: first._id,
      isRead: false,
    });
    expect((await list(token)).unreadCount).toBe(2);

    await harness.client.mutation(api.sdk.notifications.markAllRead, { token });
    expect((await list(token)).unreadCount).toBe(0);
    // idempotente
    await harness.client.mutation(api.sdk.notifications.markAllRead, { token });
    const reads = await harness.root.run(
      async (ctx) => await ctx.db.query("notificationReads").collect(),
    );
    expect(reads).toHaveLength(2);
  });

  test("a leitura é por usuário: um ler não marca para o outro", async () => {
    const { harness, app, ana, beto, notify, tokenOf, list } = await env();
    await notify(app.clientDocId, "geral", { kind: "all" });
    await harness.client.mutation(api.sdk.notifications.markAllRead, { token: await tokenOf(ana) });
    expect((await list(await tokenOf(beto))).unreadCount).toBe(1);
  });

  test("não marca notificação de outro client nem fora do público (NOT_FOUND)", async () => {
    const { harness, app, appB, ana, beto, notify, tokenOf } = await env();
    const { notificationId: doB } = await notify(appB.clientDocId, "do B", { kind: "all" });
    const { notificationId: soBeto } = await notify(app.clientDocId, "so beto", {
      kind: "users",
      userIds: [beto],
    });
    const token = await tokenOf(ana);
    for (const notificationId of [doB, soBeto]) {
      await expect(
        harness.client.mutation(api.sdk.notifications.markRead, { token, notificationId }),
      ).rejects.toThrow(/NOT_FOUND/);
    }
  });
});
