// App público (SPA) com credencial de servidor: o backend do app usa a Management API
// (client_credentials) com um segredo próprio, sem virar client confidencial.
import { describe, expect, test } from "vitest";
import { internal } from "../_generated/api";
import { hashClientSecret } from "../lib/clientSecret";
import { createOidcTest, createTenantAndClient } from "../../tests/oidc/setup";
import { api, grantTo, mkUser } from "../../tests/management/setup";

const system = { type: "system" as const };
const SERVER_SECRET = "segredo-do-servidor-do-app-123456";

async function token(
  harness: ReturnType<typeof createOidcTest>,
  slug: string,
  clientId: string,
  secret: string,
) {
  return await harness.root.fetch(`/t/${slug}/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "client_credentials",
      client_id: clientId,
      client_secret: secret,
    }).toString(),
  });
}

async function spa() {
  const harness = createOidcTest();
  const app = await createTenantAndClient(harness, {
    name: "MY·SHORT",
    type: "public",
    signupMode: "invite",
    redirectUris: ["https://short.mmlo.app/callback"],
  });
  await harness.root.mutation(internal.accessSchema.set, {
    actor: system,
    clientId: app.clientDocId,
    profiles: [{ key: "gerente", dimensions: [] }],
    scopes: [],
    modifiers: [],
    dimensions: [],
  });
  return { harness, app };
}

describe("credencial de servidor de app público", () => {
  test("sem credencial, app público não pede token de servidor nem escopo de gestão", async () => {
    const { harness, app } = await spa();
    const res = await token(harness, app.slug, app.clientId, SERVER_SECRET);
    expect(res.status).toBe(400);
    await expect(
      harness.root.mutation(internal.clients.update, {
        actor: system,
        clientId: app.clientDocId,
        managementScopes: ["grants:read"],
      }),
    ).rejects.toThrow();
  });

  test("com credencial, o servidor do app lê os grants de um usuário, com a suspensão", async () => {
    const { harness, app } = await spa();
    await harness.root.mutation(internal.clients.setServerSecret, {
      actor: system,
      clientId: app.clientDocId,
      serverSecretHash: await hashClientSecret(SERVER_SECRET),
    });
    await harness.root.mutation(internal.clients.update, {
      actor: system,
      clientId: app.clientDocId,
      managementScopes: ["grants:read"],
    });

    expect((await token(harness, app.slug, app.clientId, "errado")).status).toBe(401);
    const ok = await token(harness, app.slug, app.clientId, SERVER_SECRET);
    expect(ok.status).toBe(200);
    const accessToken = (await ok.json()).access_token as string;

    const userId = await mkUser(harness);
    await grantTo(harness, app.clientDocId, userId, "gerente");
    const before = await api(harness, app.slug, accessToken, "GET", `/grants?userId=${userId}`);
    expect(before.json.data[0]).toMatchObject({ userId, suspended: false });

    await harness.root.mutation(internal.suspension.suspend, {
      actor: system,
      clientId: app.clientDocId,
      userId,
    });
    const after = await api(harness, app.slug, accessToken, "GET", `/grants?userId=${userId}`);
    expect(after.json.data[0]).toMatchObject({ userId, suspended: true });

    // Tirar a credencial corta o acesso do servidor.
    await harness.root.mutation(internal.clients.setServerSecret, {
      actor: system,
      clientId: app.clientDocId,
      serverSecretHash: null,
    });
    expect((await token(harness, app.slug, app.clientId, SERVER_SECRET)).status).toBe(400);
  });
});
