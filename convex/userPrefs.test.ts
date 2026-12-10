import { describe, expect, test } from "vitest";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { createOidcTest, createTenantAndClient } from "../tests/oidc/setup";
import { mkUser } from "../tests/management/setup";
import {
  getEffectivePrefs,
  identityForClient,
  removePhoto,
  setPhoto,
  updatePrefs,
} from "./userPrefs";

const SYSTEM = { type: "system" as const };

async function env() {
  const harness = createOidcTest();
  const app = await createTenantAndClient(harness, { slug: "mmlo", name: "App A" });
  const user = await mkUser(harness);
  const setMode = (mode: "shared" | "own" | "off", clientDocId = app.clientDocId) =>
    harness.root.mutation(internal.clients.update, {
      actor: SYSTEM,
      clientId: clientDocId,
      userPrefsMode: mode,
    });
  const storeFile = (type = "image/png", bytes = 10) =>
    harness.root.run(
      async (ctx) => await ctx.storage.store(new Blob([new Uint8Array(bytes)], { type })),
    );
  return { harness, app, user, setMode, storeFile };
}

describe("preferências globais (central)", () => {
  test("grava e lê nome, tema e cor; null limpa", async () => {
    const { harness, user } = await env();
    await harness.root.run(async (ctx) => {
      await updatePrefs(ctx, user, null, { name: " Ana ", theme: "dark", accentColor: "#B670F8" });
    });
    const prefs = await harness.root.run(async (ctx) => await getEffectivePrefs(ctx, user, null));
    expect(prefs).toMatchObject({ name: "Ana", theme: "dark", accentColor: "#b670f8" });

    await harness.root.run(async (ctx) => {
      await updatePrefs(ctx, user, null, { accentColor: null });
    });
    const after = await harness.root.run(async (ctx) => await getEffectivePrefs(ctx, user, null));
    expect(after.accentColor).toBeUndefined();
    expect(after.name).toBe("Ana");
  });

  test("valida nome e cor", async () => {
    const { harness, user } = await env();
    await expect(
      harness.root.run(async (ctx) => await updatePrefs(ctx, user, null, { accentColor: "red" })),
    ).rejects.toThrow(/cor/i);
  });
});

describe("userPrefsMode por client", () => {
  test("shared: o app lê e grava o global", async () => {
    const { harness, app, user, setMode } = await env();
    await setMode("shared");
    const client = await harness.root.run(
      async (ctx) => (await ctx.db.get("clients", app.clientDocId))!,
    );
    await harness.root.run(async (ctx) => {
      await updatePrefs(ctx, user, client, { theme: "light" });
    });
    const global = await harness.root.run(async (ctx) => await getEffectivePrefs(ctx, user, null));
    expect(global.theme).toBe("light");
  });

  test("own: o app grava só nele e cai no global no que faltar", async () => {
    const { harness, app, user, setMode } = await env();
    await setMode("own");
    await harness.root.run(async (ctx) => {
      await updatePrefs(ctx, user, null, { name: "Ana", theme: "dark" });
      const client = (await ctx.db.get("clients", app.clientDocId))!;
      await updatePrefs(ctx, user, client, { theme: "light" });
    });
    const { inApp, global } = await harness.root.run(async (ctx) => {
      const client = (await ctx.db.get("clients", app.clientDocId))!;
      return {
        inApp: await getEffectivePrefs(ctx, user, client),
        global: await getEffectivePrefs(ctx, user, null),
      };
    });
    expect(inApp).toMatchObject({ mode: "own", name: "Ana", theme: "light" });
    expect(global.theme).toBe("dark");
  });

  test("own em um app não vaza para outro app own", async () => {
    const { harness, app, user, setMode } = await env();
    const other = await harness.root.mutation(internal.clients.create, {
      actor: SYSTEM,
      tenantId: app.tenantId,
      name: "App B",
      type: "public",
      redirectUris: ["https://b.mmlo.app/cb"],
      signupMode: "invite",
      userPrefsMode: "own",
    });
    await setMode("own");
    await harness.root.run(async (ctx) => {
      const a = (await ctx.db.get("clients", app.clientDocId))!;
      await updatePrefs(ctx, user, a, { accentColor: "#ff0000" });
    });
    const inB = await harness.root.run(async (ctx) => {
      const b = (await ctx.db.get("clients", other as Id<"clients">))!;
      return await getEffectivePrefs(ctx, user, b);
    });
    expect(inB.accentColor).toBeUndefined();
  });

  test("off: gravar é recusado e a leitura traz só nome e foto globais", async () => {
    const { harness, app, user, setMode } = await env();
    await setMode("off");
    await harness.root.run(async (ctx) => {
      await updatePrefs(ctx, user, null, { name: "Ana", theme: "dark" });
    });
    await expect(
      harness.root.run(async (ctx) => {
        const client = (await ctx.db.get("clients", app.clientDocId))!;
        await updatePrefs(ctx, user, client, { theme: "light" });
      }),
    ).rejects.toThrow(/desligad/i);
    const prefs = await harness.root.run(async (ctx) => {
      const client = (await ctx.db.get("clients", app.clientDocId))!;
      return await getEffectivePrefs(ctx, user, client);
    });
    expect(prefs).toMatchObject({ mode: "off", name: "Ana" });
    expect(prefs.theme).toBeUndefined();
  });
});

describe("foto", () => {
  test("aceita imagem, devolve URL e apaga a anterior ao trocar", async () => {
    const { harness, user, storeFile } = await env();
    const first = await storeFile();
    const second = await storeFile("image/jpeg");
    const url = await harness.root.run(async (ctx) => await setPhoto(ctx, user, null, first));
    expect(url).toMatch(/^https?:\/\//);
    await harness.root.run(async (ctx) => await setPhoto(ctx, user, null, second));
    const firstMeta = await harness.root.run(
      async (ctx) => await ctx.db.system.get("_storage", first),
    );
    expect(firstMeta).toBeNull();
    const prefs = await harness.root.run(async (ctx) => await getEffectivePrefs(ctx, user, null));
    expect(prefs.photoUrl).toMatch(/^https?:\/\//);
  });

  test("recusa arquivo que não é imagem ou acima de 2 MB", async () => {
    const { harness, user, storeFile } = await env();
    const pdf = await storeFile("application/pdf");
    await expect(
      harness.root.run(async (ctx) => await setPhoto(ctx, user, null, pdf)),
    ).rejects.toThrow(/imagem/i);
    const big = await storeFile("image/png", 2 * 1024 * 1024 + 1);
    await expect(
      harness.root.run(async (ctx) => await setPhoto(ctx, user, null, big)),
    ).rejects.toThrow(/2 MB/);
  });

  test("remover a foto apaga o arquivo", async () => {
    const { harness, user, storeFile } = await env();
    const file = await storeFile();
    await harness.root.run(async (ctx) => await setPhoto(ctx, user, null, file));
    await harness.root.run(async (ctx) => await removePhoto(ctx, user, null));
    const prefs = await harness.root.run(async (ctx) => await getEffectivePrefs(ctx, user, null));
    expect(prefs.photoUrl).toBeNull();
  });

  test("recusa setPhoto com storageId pertencente a outro usuário e preserva o arquivo", async () => {
    const { harness, user: ana, storeFile } = await env();
    const bob = await harness.root.run(async (ctx) =>
      ctx.db.insert("users", { createdAt: Date.now() }),
    );
    const anaFile = await storeFile();
    await harness.root.run(async (ctx) => await setPhoto(ctx, ana, null, anaFile));

    await expect(
      harness.root.run(async (ctx) => await setPhoto(ctx, bob, null, anaFile)),
    ).rejects.toThrow(/FORBIDDEN/);

    // Arquivo da Ana continua intacto no storage
    const meta = await harness.root.run(
      async (ctx) => await ctx.db.system.get("_storage", anaFile),
    );
    expect(meta).not.toBeNull();
  });

  test("recusa setPhoto com storageId de imagem de novidade (announcement)", async () => {
    const { harness, app, user: bob, storeFile } = await env();
    const img = await storeFile();
    await harness.root.run(async (ctx) => {
      await ctx.db.insert("announcements", {
        tenantId: app.tenantId,
        clientId: app.clientDocId,
        title: "Novidade",
        description: "Descrição",
        imageStorageIds: [img],
        audience: { kind: "all" },
        expiresAt: Date.now() + 86_400_000,
        createdAt: Date.now(),
        createdBy: { type: "system" },
      });
    });

    await expect(
      harness.root.run(async (ctx) => await setPhoto(ctx, bob, null, img)),
    ).rejects.toThrow(/FORBIDDEN/);
  });
});

describe("identityForClient (nome e foto do token)", () => {
  test("usa as prefs efetivas do client e, sem elas, nada", async () => {
    const { harness, app, user, setMode, storeFile } = await env();
    await setMode("own");
    const file = await storeFile();
    const before = await harness.root.run(
      async (ctx) => await identityForClient(ctx, user, app.clientDocId),
    );
    expect(before).toEqual({});
    await harness.root.run(async (ctx) => {
      await updatePrefs(ctx, user, null, { name: "Ana" });
      const client = (await ctx.db.get("clients", app.clientDocId))!;
      await setPhoto(ctx, user, client, file);
    });
    const after = await harness.root.run(
      async (ctx) => await identityForClient(ctx, user, app.clientDocId),
    );
    expect(after.name).toBe("Ana");
    expect(after.picture).toMatch(/^https?:\/\//);
  });
});

describe("emissão do token lê as preferências", () => {
  test("getUserTokenContext traz nome e foto das prefs do client", async () => {
    const { harness, app, user } = await env();
    await harness.root.run(async (ctx) => {
      await updatePrefs(ctx, user, null, { name: "Ana Prefs" });
    });
    const tokenCtx = await harness.root.query(internal.oidc.store.getUserTokenContext, {
      userId: user,
      clientDocId: app.clientDocId,
    });
    expect(tokenCtx.prefs).toEqual({ name: "Ana Prefs" });
  });
});
