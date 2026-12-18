import { describe, expect, test, vi, afterEach } from "vitest";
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
const DAY = 24 * 60 * 60 * 1000;
type Audience =
  | { kind: "all" }
  | { kind: "users"; userIds: Id<"users">[] }
  | { kind: "grants"; profiles: string[]; permissions: string[] };

afterEach(() => {
  vi.useRealTimers();
});

async function env() {
  const e = await createSdkEnv();
  const appB = await createSecondApp(e.harness, e.app);
  const ana = await mkUser(e.harness);
  const beto = await mkUser(e.harness);
  await grantTo(e.harness, e.app.clientDocId, ana, "gerente", ["relatorios"]);
  await grantTo(e.harness, e.app.clientDocId, beto, "operador");
  await grantTo(e.harness, appB.clientDocId, ana, "gerente");
  const publish = (
    clientId: Id<"clients">,
    title: string,
    audience: Audience = { kind: "all" },
    expiresAt = Date.now() + 7 * DAY,
  ) =>
    e.harness.root.mutation(internal.announcements.create, {
      actor: SYSTEM,
      clientId,
      title,
      description: "descrição",
      imageStorageIds: [],
      audience,
      expiresAt,
    });
  const unread = async (userId: Id<"users">, app = e.app) =>
    (
      await e.harness.client.query(api.sdk.announcements.listUnread, {
        token: await userAccessToken(e.harness, app, userId),
      })
    ).map((a) => a.title);
  return { ...e, appB, ana, beto, publish, unread };
}

describe("sdk.announcements (WhatsNew)", () => {
  test("isolamento por client: só as novidades do app do token", async () => {
    const { app, appB, ana, publish, unread } = await env();
    await publish(app.clientDocId, "do A");
    await publish(appB.clientDocId, "do B");
    expect(await unread(ana)).toEqual(["do A"]);
    expect(await unread(ana, appB)).toEqual(["do B"]);
  });

  test("isolamento por grant: perfil, permissão e usuários", async () => {
    const { app, ana, beto, publish, unread } = await env();
    await publish(app.clientDocId, "gerentes", {
      kind: "grants",
      profiles: ["gerente"],
      permissions: [],
    });
    await publish(app.clientDocId, "relatorios", {
      kind: "grants",
      profiles: [],
      permissions: ["relatorios"],
    });
    await publish(app.clientDocId, "so beto", { kind: "users", userIds: [beto] });
    expect(await unread(ana)).toEqual(["gerentes", "relatorios"]);
    expect(await unread(beto)).toEqual(["so beto"]);
  });

  test("mais antigas primeiro e some depois de expirar", async () => {
    const { app, ana, publish, unread } = await env();
    await publish(app.clientDocId, "primeira", { kind: "all" }, Date.now() + DAY);
    await publish(app.clientDocId, "segunda", { kind: "all" }, Date.now() + 3 * DAY);
    expect(await unread(ana)).toEqual(["primeira", "segunda"]);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 2 * DAY);
    // o token também precisa ser novo (o anterior expirou com o relógio)
    expect(await unread(ana)).toEqual(["segunda"]);
  });

  test("marcar como vista é por usuário e só para quem está no público", async () => {
    const { harness, app, appB, ana, beto, publish, unread } = await env();
    const { announcementId } = await publish(app.clientDocId, "geral");
    const { announcementId: doB } = await publish(appB.clientDocId, "do B");
    const token = await userAccessToken(harness, app, ana);
    await harness.client.mutation(api.sdk.announcements.markRead, { token, announcementId });
    await harness.client.mutation(api.sdk.announcements.markRead, { token, announcementId });
    expect(await unread(ana)).toEqual([]);
    expect(await unread(beto)).toEqual(["geral"]);
    await expect(
      harness.client.mutation(api.sdk.announcements.markRead, { token, announcementId: doB }),
    ).rejects.toThrow(/NOT_FOUND/);
    const reads = await harness.root.run(
      async (ctx) => await ctx.db.query("announcementReads").collect(),
    );
    expect(reads).toHaveLength(1);
  });

  test("histórico: lidas e não lidas, vencidas incluídas, mais novas primeiro, no público", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const { harness, app, appB, ana, beto, publish } = await env();
    const { announcementId: velha } = await publish(
      app.clientDocId,
      "velha",
      { kind: "all" },
      Date.now() + DAY,
    );
    vi.setSystemTime(Date.now() + 1000);
    await publish(app.clientDocId, "nova", { kind: "all" }, Date.now() + 7 * DAY);
    vi.setSystemTime(Date.now() + 1000);
    await publish(app.clientDocId, "so beto", { kind: "users", userIds: [beto] });
    await publish(appB.clientDocId, "do B");
    const token = await userAccessToken(harness, app, ana);
    await harness.client.mutation(api.sdk.announcements.markRead, { token, announcementId: velha });
    vi.setSystemTime(Date.now() + 2 * DAY);
    const list = await harness.client.query(api.sdk.announcements.list, {
      token: await userAccessToken(harness, app, ana),
    });
    expect(list.map((a) => [a.title, a.isRead])).toEqual([
      ["nova", false],
      ["velha", true],
    ]);
    expect(list[0]).toMatchObject({ description: "descrição", imageUrls: [] });
  });

  test("histórico: no máximo as 50 mais recentes", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const { harness, app, ana, publish } = await env();
    for (let i = 0; i < 52; i++) {
      vi.setSystemTime(Date.now() + 1000);
      await publish(app.clientDocId, `n${i}`);
    }
    const list = await harness.client.query(api.sdk.announcements.list, {
      token: await userAccessToken(harness, app, ana),
    });
    expect(list).toHaveLength(50);
    expect(list[0].title).toBe("n51");
    expect(list[49].title).toBe("n2");
  });
});
