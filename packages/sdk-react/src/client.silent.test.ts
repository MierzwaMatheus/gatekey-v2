import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GateKeyClient } from "./client";

const ISSUER = "https://auth.mmlo.app/t/mmlo";
const CLIENT_ID = "gk_app_demo";
const REDIRECT_URI = "https://app.mmlo.app/callback";

function makeClient(extra: { silentSignIn?: boolean | ((url: URL) => boolean) } = {}) {
  const navigations: string[] = [];
  const client = new GateKeyClient({
    issuer: ISSUER,
    clientId: CLIENT_ID,
    redirectUri: REDIRECT_URI,
    fetch: vi.fn(async () => new Response("not found", { status: 404 })),
    onNavigate: (url) => {
      navigations.push(url);
    },
    ...extra,
  });
  return { client, navigations };
}

describe("entrada silenciosa (prompt=none) ao abrir o app sem refresh token", () => {
  beforeEach(() => {
    window.sessionStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("confere a sessão no GateKey sem mostrar a tela de entrada", async () => {
    const { client, navigations } = makeClient();

    await client.initialize();

    expect(navigations).toHaveLength(1);
    const url = new URL(navigations[0]!);
    expect(url.origin + url.pathname).toBe(`${ISSUER}/authorize`);
    expect(url.searchParams.get("prompt")).toBe("none");
    expect(client.getSnapshot().status).toBe("loading");
    client.dispose();
  });

  it("não tenta de novo na mesma aba logo depois (evita laço)", async () => {
    const first = makeClient();
    await first.client.initialize();
    first.client.dispose();

    const second = makeClient();
    await second.client.initialize();

    expect(second.navigations).toHaveLength(0);
    expect(second.client.getSnapshot().status).toBe("unauthenticated");
    second.client.dispose();
  });

  it("com silentSignIn: false mostra a tela de entrada direto", async () => {
    const { client, navigations } = makeClient({ silentSignIn: false });

    await client.initialize();

    expect(navigations).toHaveLength(0);
    expect(client.getSnapshot().status).toBe("unauthenticated");
    client.dispose();
  });

  it("login_required na volta silenciosa vira tela de entrada sem erro", async () => {
    const { client, navigations } = makeClient();
    await client.initialize();
    const state = new URL(navigations[0]!).searchParams.get("state")!;

    await client.handleCallback(
      `${REDIRECT_URI}?error=login_required&error_description=x&state=${state}`,
    );

    expect(client.getSnapshot().status).toBe("unauthenticated");
    expect(client.getSnapshot().error).toBeNull();
    client.dispose();
  });

  it("acesso negado na volta silenciosa continua mostrando o erro", async () => {
    const { client, navigations } = makeClient();
    await client.initialize();
    const state = new URL(navigations[0]!).searchParams.get("state")!;

    await expect(
      client.handleCallback(`${REDIRECT_URI}?error=access_denied&state=${state}`),
    ).rejects.toMatchObject({ code: "access_denied" });
    expect(client.getSnapshot().error).not.toBeNull();
    client.dispose();
  });

  it("com função, só tenta nas URLs que ela aceitar", async () => {
    const { client, navigations } = makeClient({ silentSignIn: () => false });

    await client.initialize();

    expect(navigations).toHaveLength(0);
    expect(client.getSnapshot().status).toBe("unauthenticated");
    client.dispose();
  });

  it("entrada pelo botão não é silenciosa", async () => {
    const { client, navigations } = makeClient({ silentSignIn: false });

    await client.login();

    expect(new URL(navigations[0]!).searchParams.get("prompt")).toBeNull();
    client.dispose();
  });
});

describe("renovação recusada pelo GateKey", () => {
  it("vira 'sessão expirou', não 'login expirou antes de terminar'", async () => {
    const client = new GateKeyClient({
      issuer: ISSUER,
      clientId: CLIENT_ID,
      redirectUri: REDIRECT_URI,
      silentSignIn: false,
      refreshStorage: { get: () => "rt_old", set: () => {}, clear: () => {} },
      fetch: vi.fn(
        async () =>
          new Response(JSON.stringify({ error: "invalid_grant", error_description: "revoked" }), {
            status: 400,
            headers: { "Content-Type": "application/json" },
          }),
      ),
      onNavigate: () => {},
    });

    await client.refresh();

    const error = client.getSnapshot().error as { code?: string; message: string } | null;
    expect(error?.code).toBe("refresh_failed");
    expect(error?.message).toBe("Sua sessão expirou. Entre de novo.");
    client.dispose();
  });
});
