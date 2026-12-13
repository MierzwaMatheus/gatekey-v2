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
});
