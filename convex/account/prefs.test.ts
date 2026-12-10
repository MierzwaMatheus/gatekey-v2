import { describe, expect, test } from "vitest";
import { api } from "../_generated/api";
import { createOidcTest, createVerifiedUser } from "../../tests/oidc/setup";

describe("account.prefs (tela /conta: preferências globais)", () => {
  test("anônimo é recusado", async () => {
    const harness = createOidcTest();
    await expect(harness.client.query(api.account.prefs.get, {})).rejects.toThrow(
      /UNAUTHENTICATED/,
    );
  });

  test("edita nome, tema e cor; lê com o e-mail", async () => {
    const harness = createOidcTest();
    const ana = await createVerifiedUser(harness, "ana@mmlo.app");
    await ana.asUser.mutation(api.account.prefs.update, {
      name: "Ana",
      theme: "light",
      accentColor: "#BEF264",
    });
    const prefs = await ana.asUser.query(api.account.prefs.get, {});
    expect(prefs).toMatchObject({
      name: "Ana",
      theme: "light",
      accentColor: "#bef264",
      email: "ana@mmlo.app",
      photoUrl: null,
    });
    await ana.asUser.mutation(api.account.prefs.update, { name: null });
    expect((await ana.asUser.query(api.account.prefs.get, {})).name).toBeUndefined();
  });

  test("foto: upload, troca e remoção", async () => {
    const harness = createOidcTest();
    const ana = await createVerifiedUser(harness, "ana@mmlo.app");
    const uploadUrl = await ana.asUser.mutation(api.account.prefs.generatePhotoUploadUrl, {});
    expect(uploadUrl).toMatch(/^https?:\/\//);
    const storageId = await harness.root.run(
      async (ctx) => await ctx.storage.store(new Blob([new Uint8Array(4)], { type: "image/png" })),
    );
    const url = await ana.asUser.mutation(api.account.prefs.setPhoto, { storageId });
    expect((await ana.asUser.query(api.account.prefs.get, {})).photoUrl).toBe(url);
    await ana.asUser.mutation(api.account.prefs.removePhoto, {});
    expect((await ana.asUser.query(api.account.prefs.get, {})).photoUrl).toBeNull();
  });
});
