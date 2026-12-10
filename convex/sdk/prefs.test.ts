import { describe, expect, test } from "vitest";
import { api, internal } from "../_generated/api";
import {
  createSdkEnv,
  createSecondApp,
  grantTo,
  mkUser,
  userAccessToken,
} from "../../tests/sdk/setup";

const SYSTEM = { type: "system" as const };

async function env() {
  const e = await createSdkEnv();
  const appB = await createSecondApp(e.harness, e.app);
  const ana = await mkUser(e.harness);
  await grantTo(e.harness, e.app.clientDocId, ana, "gerente");
  await grantTo(e.harness, appB.clientDocId, ana, "gerente");
  const tokenA = await userAccessToken(e.harness, e.app, ana);
  const tokenB = await userAccessToken(e.harness, appB, ana);
  const setMode = (clientId: typeof e.app.clientDocId, mode: "shared" | "own" | "off") =>
    e.harness.root.mutation(internal.clients.update, {
      actor: SYSTEM,
      clientId,
      userPrefsMode: mode,
    });
  return { ...e, appB, ana, tokenA, tokenB, setMode };
}

describe("sdk.prefs", () => {
  test("sem token válido: UNAUTHENTICATED", async () => {
    const { harness } = await env();
    await expect(harness.client.query(api.sdk.prefs.get, { token: "x" })).rejects.toThrow(
      /UNAUTHENTICATED/,
    );
  });

  test("shared: o que um app grava aparece no outro app shared e na central", async () => {
    const { harness, tokenA, tokenB } = await env();
    await harness.client.mutation(api.sdk.prefs.update, {
      token: tokenA,
      name: "Ana",
      theme: "dark",
      accentColor: "#22D3EE",
    });
    const inB = await harness.client.query(api.sdk.prefs.get, { token: tokenB });
    expect(inB).toMatchObject({
      mode: "shared",
      name: "Ana",
      theme: "dark",
      accentColor: "#22d3ee",
    });
  });

  test("own: cada app guarda o seu; o global segue igual", async () => {
    const { harness, app, appB, tokenA, tokenB, setMode } = await env();
    await setMode(app.clientDocId, "own");
    await setMode(appB.clientDocId, "own");
    await harness.client.mutation(api.sdk.prefs.update, { token: tokenA, theme: "light" });
    const inA = await harness.client.query(api.sdk.prefs.get, { token: tokenA });
    const inB = await harness.client.query(api.sdk.prefs.get, { token: tokenB });
    expect(inA.theme).toBe("light");
    expect(inB.theme).toBeUndefined();
  });

  test("off: leitura traz mode off e gravar é recusado", async () => {
    const { harness, app, tokenA, setMode } = await env();
    await setMode(app.clientDocId, "off");
    const prefs = await harness.client.query(api.sdk.prefs.get, { token: tokenA });
    expect(prefs.mode).toBe("off");
    await expect(
      harness.client.mutation(api.sdk.prefs.update, { token: tokenA, theme: "dark" }),
    ).rejects.toThrow(/PREFS_DISABLED/);
    await expect(
      harness.client.mutation(api.sdk.prefs.generatePhotoUploadUrl, { token: tokenA }),
    ).rejects.toThrow(/PREFS_DISABLED/);
  });

  test("foto: upload URL, setPhoto devolve a URL e get mostra", async () => {
    const { harness, tokenA } = await env();
    const url = await harness.client.mutation(api.sdk.prefs.generatePhotoUploadUrl, {
      token: tokenA,
    });
    expect(url).toMatch(/^https?:\/\//);
    const storageId = await harness.root.run(
      async (ctx) => await ctx.storage.store(new Blob([new Uint8Array(4)], { type: "image/png" })),
    );
    const photoUrl = await harness.client.mutation(api.sdk.prefs.setPhoto, {
      token: tokenA,
      storageId,
    });
    expect(photoUrl).toMatch(/^https?:\/\//);
    const prefs = await harness.client.query(api.sdk.prefs.get, { token: tokenA });
    expect(prefs.photoUrl).toBe(photoUrl);
    await harness.client.mutation(api.sdk.prefs.removePhoto, { token: tokenA });
    expect((await harness.client.query(api.sdk.prefs.get, { token: tokenA })).photoUrl).toBeNull();
  });
});
