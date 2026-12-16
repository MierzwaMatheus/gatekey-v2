import { describe, expect, test } from "vitest";
import { api, internal } from "../_generated/api";
import { createAuthTest } from "../../tests/auth/setup";
import { hasOtherLoginMethod } from "./google";
import { createOidcTest, createVerifiedUser } from "../../tests/oidc/setup";

const googleProfile = { id: "sub-1", email: "ana@gmail.com", emailVerified: true };

describe("Google na tela de conta (#28)", () => {
  test("conta com senha: mostra o Google conectado e permite desconectar", async () => {
    const harness = createOidcTest();
    const user = await createVerifiedUser(harness, "ana@gmail.com");
    const linked = await harness.root.mutation(internal.users.createUserGoogle, {
      method: { name: "google", profile: googleProfile },
    });
    expect(linked).toBe(user.userId);

    const status = await user.asUser.query(api.account.google.status);
    expect(status).toEqual({ connected: true, email: "ana@gmail.com", canDisconnect: true });

    await user.asUser.mutation(api.account.google.disconnect);
    expect(await user.asUser.query(api.account.google.status)).toMatchObject({
      connected: false,
    });

    // Depois de desconectar, o mesmo Gmail não religa sozinho pelo e-mail.
    await expect(
      harness.root.mutation(internal.users.createUserGoogle, {
        method: { name: "google", profile: googleProfile },
      }),
    ).rejects.toThrow(/GOOGLE_LINK_BLOCKED/);

    // Só a própria pessoa, logada, libera o vínculo de novo (botão Conectar).
    await user.asUser.mutation(api.account.google.allowConnect);
    expect(
      await harness.root.mutation(internal.users.createUserGoogle, {
        method: { name: "google", profile: googleProfile },
      }),
    ).toBe(user.userId);
  });

  test("conta só com Google não tem outro jeito de entrar (não pode desconectar)", async () => {
    const { root: t } = createAuthTest();
    const userId = await t.mutation(internal.users.createUserGoogle, {
      method: { name: "google", profile: googleProfile },
    });
    expect(await t.run((ctx) => hasOtherLoginMethod(ctx, userId))).toBe(false);
  });
});
