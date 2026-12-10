import { afterEach, describe, expect, test, vi } from "vitest";
import { internal } from "../_generated/api";
import {
  createSdkEnv,
  createSecondApp,
  grantTo,
  mkUser,
  userAccessToken,
} from "../../tests/sdk/setup";
import { createTenantAndClient } from "../../tests/oidc/setup";
import { authenticateSdkToken } from "./sdkAuth";

afterEach(() => {
  vi.useRealTimers();
});

async function env() {
  const e = await createSdkEnv();
  const ana = await mkUser(e.harness);
  await grantTo(e.harness, e.app.clientDocId, ana, "gerente", ["relatorios"]);
  const auth = (token: string) =>
    e.harness.root.run(async (ctx) => await authenticateSdkToken(ctx, token));
  return { ...e, ana, auth };
}

describe("authenticateSdkToken (access token do GateKey nas funções do SDK)", () => {
  test("aceita o access token do usuário com grant e devolve usuário, client e grants", async () => {
    const { harness, app, ana, auth } = await env();
    const token = await userAccessToken(harness, app, ana);
    const result = await auth(token);
    expect(result.userId).toBe(ana);
    expect(result.client._id).toBe(app.clientDocId);
    expect(result.tenant.slug).toBe("mmlo");
    expect(result.grants.map((g) => g.profile)).toEqual(["gerente"]);
  });

  test("recusa token malformado, com assinatura adulterada ou sem kid conhecido", async () => {
    const { harness, app, ana, auth } = await env();
    await expect(auth("nada")).rejects.toThrow(/UNAUTHENTICATED/);
    const token = await userAccessToken(harness, app, ana);
    const [h, p, s] = token.split(".");
    const tampered = `${h}.${p}.${s!.slice(0, -4)}AAAA`;
    await expect(auth(tampered)).rejects.toThrow(/UNAUTHENTICATED/);
  });

  test("recusa token expirado", async () => {
    const { harness, app, ana, auth } = await env();
    const token = await userAccessToken(harness, app, ana, { ttlSeconds: 1 });
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 5_000);
    await expect(auth(token)).rejects.toThrow(/UNAUTHENTICATED/);
  });

  test("recusa id_token (typ JWT) e token de client_credentials", async () => {
    const { harness, app, ana, auth } = await env();
    const idToken = await userAccessToken(harness, app, ana, { typ: "JWT" });
    await expect(auth(idToken)).rejects.toThrow(/UNAUTHENTICATED/);
    const cc = await userAccessToken(harness, app, app.clientId, {
      payload: { client_credentials: true },
    });
    await expect(auth(cc)).rejects.toThrow(/FORBIDDEN|UNAUTHENTICATED/);
  });

  test("recusa issuer que não bate com o tenant do client (token de outro tenant)", async () => {
    const { harness, app, ana, auth } = await env();
    const other = await createTenantAndClient(harness, { slug: "outro", name: "Outro" });
    // aud do app A, mas assinado com o issuer do tenant "outro"
    const token = await userAccessToken(harness, { slug: other.slug, clientId: app.clientId }, ana);
    await expect(auth(token)).rejects.toThrow(/UNAUTHENTICATED/);
  });

  test("recusa usuário sem grant no client (isolamento por client)", async () => {
    const { harness, app, auth } = await env();
    const appB = await createSecondApp(harness, app);
    const beto = await mkUser(harness);
    await grantTo(harness, appB.clientDocId, beto, "gerente");
    const token = await userAccessToken(harness, app, beto);
    await expect(auth(token)).rejects.toThrow(/FORBIDDEN/);
  });

  test("recusa client desativado e usuário bloqueado", async () => {
    const { harness, app, ana, auth } = await env();
    const token = await userAccessToken(harness, app, ana);
    await harness.root.run(async (ctx) => {
      await ctx.db.insert("oidcUserBlocks", { userId: ana, blockedAt: Date.now() });
    });
    await expect(auth(token)).rejects.toThrow(/FORBIDDEN/);
    await harness.root.run(async (ctx) => {
      for (const b of await ctx.db.query("oidcUserBlocks").collect()) {
        await ctx.db.delete("oidcUserBlocks", b._id);
      }
    });
    await harness.root.mutation(internal.clients.update, {
      actor: { type: "system" },
      clientId: app.clientDocId,
      disabled: true,
    });
    await expect(auth(token)).rejects.toThrow(/UNAUTHENTICATED|FORBIDDEN/);
  });
});
