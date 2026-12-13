import { describe, expect, test } from "vitest";
import { internal } from "./_generated/api";
import { createSdkEnv, grantTo, mkUser } from "../tests/sdk/setup";

const SYSTEM = { type: "system" as const };
const DAY = 24 * 60 * 60 * 1000;

async function env() {
  const e = await createSdkEnv();
  const ana = await mkUser(e.harness);
  await grantTo(e.harness, e.app.clientDocId, ana, "gerente");
  const image = (type = "image/png") =>
    e.harness.root.run(
      async (ctx) => await ctx.storage.store(new Blob([new Uint8Array(4)], { type })),
    );
  const base = () => ({
    actor: SYSTEM,
    clientId: e.app.clientDocId,
    title: "Nova tela",
    description: "Agora dá para filtrar por loja.",
    imageStorageIds: [],
    audience: { kind: "all" as const },
    expiresAt: Date.now() + 7 * DAY,
  });
  return { ...e, ana, image, base };
}

describe("announcements (núcleo)", () => {
  test("cria, grava o app de origem e audita", async () => {
    const { harness, app, base } = await env();
    const { announcementId, recipientCount } = await harness.root.mutation(
      internal.announcements.create,
      { ...base(), link: "https://a.mmlo.app/novo" },
    );
    expect(recipientCount).toBe(1);
    const doc = await harness.root.run(
      async (ctx) => await ctx.db.get("announcements", announcementId),
    );
    expect(doc).toMatchObject({
      tenantId: app.tenantId,
      clientId: app.clientDocId,
      title: "Nova tela",
      link: "https://a.mmlo.app/novo",
    });
    const audit = await harness.root.run(async (ctx) => await ctx.db.query("auditLog").collect());
    expect(audit.some((a) => a.action === "announcement.created")).toBe(true);
  });

  test("valida título, link, prazo, imagens e público", async () => {
    const { harness, base, image } = await env();
    const create = (over: Record<string, unknown>) =>
      harness.root.mutation(internal.announcements.create, { ...base(), ...over });
    await expect(create({ title: " " })).rejects.toThrow(/título/i);
    await expect(create({ link: "javascript:alert(1)" })).rejects.toThrow(/link/i);
    await expect(create({ expiresAt: Date.now() - 1 })).rejects.toThrow(/futuro/i);
    const pdf = await image("application/pdf");
    await expect(create({ imageStorageIds: [pdf] })).rejects.toThrow(/imagem/i);
    await expect(
      create({ audience: { kind: "grants", profiles: ["fantasma"], permissions: [] } }),
    ).rejects.toThrow(/UNKNOWN_PROFILE/);
  });

  test("atualiza, apaga imagens removidas e grava audit", async () => {
    const { harness, base, image } = await env();
    const [img1, img2] = [await image(), await image()];
    const { announcementId } = await harness.root.mutation(internal.announcements.create, {
      ...base(),
      imageStorageIds: [img1, img2],
    });
    const { actor, description, audience, expiresAt } = base();
    await harness.root.mutation(internal.announcements.update, {
      actor,
      description,
      audience,
      expiresAt,
      announcementId,
      title: "Nova tela 2",
      imageStorageIds: [img2],
    });
    const doc = await harness.root.run(
      async (ctx) => await ctx.db.get("announcements", announcementId),
    );
    expect(doc?.title).toBe("Nova tela 2");
    expect(
      await harness.root.run(async (ctx) => await ctx.db.system.get("_storage", img1)),
    ).toBeNull();
  });

  test("remover apaga leituras e imagens", async () => {
    const { harness, app, ana, base, image } = await env();
    const img = await image();
    const { announcementId } = await harness.root.mutation(internal.announcements.create, {
      ...base(),
      imageStorageIds: [img],
    });
    await harness.root.run(async (ctx) => {
      await ctx.db.insert("announcementReads", {
        announcementId,
        clientId: app.clientDocId,
        userId: ana,
        readAt: Date.now(),
      });
    });
    await harness.root.mutation(internal.announcements.remove, { actor: SYSTEM, announcementId });
    const left = await harness.root.run(async (ctx) => ({
      doc: await ctx.db.get("announcements", announcementId),
      reads: await ctx.db.query("announcementReads").collect(),
      img: await ctx.db.system.get("_storage", img),
    }));
    expect(left).toEqual({ doc: null, reads: [], img: null });
  });

  test("normaliza audience grants para sempre gravar permissions sem scopes", async () => {
    const { harness, base } = await env();
    const { announcementId } = await harness.root.mutation(internal.announcements.create, {
      ...base(),
      audience: { kind: "grants", profiles: ["gerente"], scopes: ["legado"] },
    });
    const created = await harness.root.run(
      async (ctx) => await ctx.db.get("announcements", announcementId),
    );
    expect(created?.audience).toEqual({
      kind: "grants",
      profiles: ["gerente"],
      permissions: [],
    });

    const { actor, title, description, imageStorageIds, expiresAt } = base();
    await harness.root.mutation(internal.announcements.update, {
      actor,
      announcementId,
      title,
      description,
      imageStorageIds,
      expiresAt,
      audience: { kind: "grants", profiles: ["gerente"], scopes: ["legado"] },
    });
    const updated = await harness.root.run(
      async (ctx) => await ctx.db.get("announcements", announcementId),
    );
    expect(updated?.audience).toEqual({
      kind: "grants",
      profiles: ["gerente"],
      permissions: [],
    });
  });

  test("lista do client, mais novas primeiro, com URLs das imagens", async () => {
    const { harness, app, base, image } = await env();
    await harness.root.mutation(internal.announcements.create, { ...base(), title: "um" });
    await harness.root.mutation(internal.announcements.create, {
      ...base(),
      title: "dois",
      imageStorageIds: [await image()],
    });
    const list = await harness.root.query(internal.announcements.listByClient, {
      clientId: app.clientDocId,
    });
    expect(list.map((a) => a.title)).toEqual(["dois", "um"]);
    expect(list[0]!.imageUrls[0]).toMatch(/^https?:\/\//);
  });
});
