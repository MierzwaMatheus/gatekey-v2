import { exportJWK, generateKeyPair, SignJWT, type JSONWebKeySet } from "jose";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { GateKeyClient } from "./client";

const ISSUER = "https://auth.mmlo.app/t/mmlo";
const CLIENT_ID = "gk_app_demo";
const REDIRECT_URI = "https://app.mmlo.app/callback";
const POST_LOGOUT_URI = "https://app.mmlo.app/";

describe("GateKeyClient", () => {
  let privateKey: CryptoKey;
  let jwks: JSONWebKeySet;

  beforeAll(async () => {
    const pair = await generateKeyPair("RS256");
    privateKey = pair.privateKey;
    const publicJwk = await exportJWK(pair.publicKey);
    jwks = {
      keys: [{ ...publicJwk, kid: "k1", use: "sig", alg: "RS256" }],
    };
  });

  beforeEach(() => {
    window.sessionStorage.clear();
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  async function makeTokens(options: {
    nonce?: string;
    expiresInSec?: number;
    gv?: number;
    refreshToken?: string;
  }) {
    const now = Math.floor(Date.now() / 1000);
    const exp = now + (options.expiresInSec ?? 300);

    const accessToken = await new SignJWT({
      iss: ISSUER,
      aud: CLIENT_ID,
      sub: "user_1",
      gv: options.gv ?? 1,
      access: {
        profiles: ["gerente"],
        scopes: ["pedidos:ler"],
        modifiers: [],
      },
      roles: ["gerente"],
      grants: [
        {
          profile: "gerente",
          scopes: ["pedidos:ler"],
          modifiers: [],
          dimensions: { unidade: { id: "loja-sp" } },
        },
      ],
      profile: {
        email: "alice@mmlo.app",
        email_verified: true,
        name: "Alice",
      },
    })
      .setProtectedHeader({ alg: "RS256", kid: "k1", typ: "at+jwt" })
      .setIssuedAt(now)
      .setExpirationTime(exp)
      .sign(privateKey);

    const idToken = await new SignJWT({
      iss: ISSUER,
      aud: CLIENT_ID,
      sub: "user_1",
      ...(options.nonce ? { nonce: options.nonce } : {}),
      email: "alice@mmlo.app",
      email_verified: true,
      name: "Alice",
    })
      .setProtectedHeader({ alg: "RS256", kid: "k1" })
      .setIssuedAt(now)
      .setExpirationTime(exp)
      .sign(privateKey);

    return {
      token_type: "Bearer",
      expires_in: options.expiresInSec ?? 300,
      access_token: accessToken,
      id_token: idToken,
      refresh_token: options.refreshToken ?? "rt_v1",
    };
  }

  it("inicia login com PKCE S256, state e nonce, conclui callback e nunca grava refresh token em localStorage", async () => {
    let navigatedUrl = "";
    const tokenRequests: URLSearchParams[] = [];

    const customFetch: typeof fetch = vi.fn(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === `${ISSUER}/jwks`) {
        return new Response(JSON.stringify(jwks), { status: 200 });
      }
      if (url === `${ISSUER}/token`) {
        const body = new URLSearchParams(String(init?.body ?? ""));
        tokenRequests.push(body);
        const authUrl = new URL(navigatedUrl);
        const nonce = authUrl.searchParams.get("nonce") ?? undefined;
        const payload = await makeTokens({ nonce, refreshToken: "rt_inicial" });
        return new Response(JSON.stringify(payload), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response("not found", { status: 404 });
    });

    const client = new GateKeyClient({
      issuer: ISSUER,
      clientId: CLIENT_ID,
      redirectUri: REDIRECT_URI,
      postLogoutRedirectUri: POST_LOGOUT_URI,
      fetch: customFetch,
      onNavigate: (url) => {
        navigatedUrl = url;
      },
    });

    await client.login();

    const authorizeUrl = new URL(navigatedUrl);
    expect(authorizeUrl.origin + authorizeUrl.pathname).toBe(`${ISSUER}/authorize`);
    expect(authorizeUrl.searchParams.get("response_type")).toBe("code");
    expect(authorizeUrl.searchParams.get("client_id")).toBe(CLIENT_ID);
    expect(authorizeUrl.searchParams.get("redirect_uri")).toBe(REDIRECT_URI);
    expect(authorizeUrl.searchParams.get("code_challenge_method")).toBe("S256");
    expect(authorizeUrl.searchParams.get("code_challenge")).toBeTruthy();
    const state = authorizeUrl.searchParams.get("state")!;
    expect(state).toBeTruthy();
    expect(authorizeUrl.searchParams.get("nonce")).toBeTruthy();

    await client.handleCallback(`${REDIRECT_URI}?code=auth_code_123&state=${state}`);

    const snapshot = client.getSnapshot();
    expect(snapshot.status).toBe("authenticated");
    expect(snapshot.user?.sub).toBe("user_1");
    expect(snapshot.user?.email).toBe("alice@mmlo.app");
    expect(snapshot.accessToken).toBeTruthy();
    expect(snapshot.access.gv).toBe(1);

    // Refresh token protegido: nunca em localStorage nem sessionStorage por padrão
    expect(window.localStorage.length).toBe(0);
    expect(window.sessionStorage.length).toBe(0);

    // code_verifier enviado no /token
    expect(tokenRequests).toHaveLength(1);
    expect(tokenRequests[0]?.get("grant_type")).toBe("authorization_code");
    expect(tokenRequests[0]?.get("code")).toBe("auth_code_123");
    expect(tokenRequests[0]?.get("code_verifier")).toBeTruthy();

    client.dispose();
  });

  it("rejeita callback quando state não confere", async () => {
    let navigatedUrl = "";
    const client = new GateKeyClient({
      issuer: ISSUER,
      clientId: CLIENT_ID,
      redirectUri: REDIRECT_URI,
      onNavigate: (url) => {
        navigatedUrl = url;
      },
    });

    await client.login();
    expect(navigatedUrl).toContain("state=");

    await expect(
      client.handleCallback(`${REDIRECT_URI}?code=abc&state=state_invalido`),
    ).rejects.toMatchObject({ code: "state_mismatch" });

    client.dispose();
  });

  it("renova por evento: antes de expirar (fake timers), ao voltar o foco e ao receber 401 — com rotação de refresh token e sem polling fixo", async () => {
    vi.useFakeTimers({
      toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"],
    });
    vi.setSystemTime(new Date("2026-12-09T12:00:00Z"));

    let navigatedUrl = "";
    let refreshCount = 0;
    const seenRefreshTokens: string[] = [];

    const customFetch: typeof fetch = vi.fn(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === `${ISSUER}/jwks`) {
        return new Response(JSON.stringify(jwks), { status: 200 });
      }
      if (url === `${ISSUER}/token`) {
        const body = new URLSearchParams(String(init?.body ?? ""));
        const grantType = body.get("grant_type");
        if (grantType === "authorization_code") {
          const nonce = new URL(navigatedUrl).searchParams.get("nonce") ?? undefined;
          const payload = await makeTokens({
            nonce,
            expiresInSec: 300,
            gv: 1,
            refreshToken: "rt_1",
          });
          return new Response(JSON.stringify(payload), { status: 200 });
        }
        if (grantType === "refresh_token") {
          refreshCount += 1;
          const sentRt = body.get("refresh_token") ?? "";
          seenRefreshTokens.push(sentRt);
          const payload = await makeTokens({
            expiresInSec: 300,
            gv: 1 + refreshCount,
            refreshToken: `rt_${1 + refreshCount}`,
          });
          return new Response(JSON.stringify(payload), { status: 200 });
        }
      }
      if (url === "https://api.app.mmlo.app/orders") {
        const auth = new Headers(init?.headers).get("Authorization") ?? "";
        // Primeira chamada com token antigo retorna 401; retry com token renovado retorna 200
        if (refreshCount < 3) {
          return new Response("unauthorized", { status: 401 });
        }
        return new Response(JSON.stringify({ ok: true, auth }), { status: 200 });
      }
      return new Response("not found", { status: 404 });
    });

    const client = new GateKeyClient({
      issuer: ISSUER,
      clientId: CLIENT_ID,
      redirectUri: REDIRECT_URI,
      refreshBufferSeconds: 30,
      fetch: customFetch,
      onNavigate: (url) => {
        navigatedUrl = url;
      },
    });

    await client.login();
    const state = new URL(navigatedUrl).searchParams.get("state")!;
    await client.handleCallback(`${REDIRECT_URI}?code=c1&state=${state}`);
    expect(refreshCount).toBe(0);

    const waitForGv = (expectedGv: number) =>
      new Promise<void>((resolve, reject) => {
        const snap = client.getSnapshot();
        if (snap.error) {
          reject(snap.error);
          return;
        }
        if (snap.access.gv === expectedGv) {
          resolve();
          return;
        }
        const unsub = client.subscribe(() => {
          const next = client.getSnapshot();
          if (next.error) {
            unsub();
            reject(next.error);
          } else if (next.access.gv === expectedGv) {
            unsub();
            resolve();
          }
        });
      });

    // 1) Antes do buffer (269s): nenhum refresh disparado (sem polling!)
    await vi.advanceTimersByTimeAsync(269_000);
    expect(refreshCount).toBe(0);

    // Aos 270s (30s antes de expirar): renova automaticamente
    const gv2 = waitForGv(2);
    await vi.advanceTimersByTimeAsync(1_000);
    await gv2;
    expect(refreshCount).toBe(1);
    expect(seenRefreshTokens).toEqual(["rt_1"]);
    expect(client.getSnapshot().access.gv).toBe(2);

    // 2) Ao voltar o foco da aba: renova com o refresh rotacionado rt_2
    client.attachWindowListeners();
    const gv3 = waitForGv(3);
    window.dispatchEvent(new Event("focus"));
    await gv3;
    expect(refreshCount).toBe(2);
    expect(seenRefreshTokens).toEqual(["rt_1", "rt_2"]);
    expect(client.getSnapshot().access.gv).toBe(3);

    // 3) Ao receber 401 em fetchWithAuth: renova com rt_3 e repete a requisição
    const res = await client.fetchWithAuth("https://api.app.mmlo.app/orders");
    expect(res.status).toBe(200);
    expect(refreshCount).toBe(3);
    expect(seenRefreshTokens).toEqual(["rt_1", "rt_2", "rt_3"]);
    expect(client.getSnapshot().access.gv).toBe(4);

    client.dispose();
  });

  it("logout limpa estado local, revoga refresh token e redireciona para end_session_endpoint", async () => {
    let navigatedUrl = "";
    let revokedToken: string | null = null;

    const customFetch: typeof fetch = vi.fn(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === `${ISSUER}/jwks`) {
        return new Response(JSON.stringify(jwks), { status: 200 });
      }
      if (url === `${ISSUER}/token`) {
        const nonce = new URL(navigatedUrl).searchParams.get("nonce") ?? undefined;
        return new Response(
          JSON.stringify(await makeTokens({ nonce, refreshToken: "rt_logout" })),
          { status: 200 },
        );
      }
      if (url === `${ISSUER}/revoke`) {
        const body = new URLSearchParams(String(init?.body ?? ""));
        revokedToken = body.get("token");
        return new Response(null, { status: 200 });
      }
      return new Response("not found", { status: 404 });
    });

    const client = new GateKeyClient({
      issuer: ISSUER,
      clientId: CLIENT_ID,
      redirectUri: REDIRECT_URI,
      postLogoutRedirectUri: POST_LOGOUT_URI,
      fetch: customFetch,
      onNavigate: (url) => {
        navigatedUrl = url;
      },
    });

    await client.login();
    const state = new URL(navigatedUrl).searchParams.get("state")!;
    await client.handleCallback(`${REDIRECT_URI}?code=c1&state=${state}`);

    await client.logout();

    expect(client.getSnapshot().status).toBe("unauthenticated");
    expect(client.getSnapshot().accessToken).toBeNull();
    expect(client.getSnapshot().user).toBeNull();
    expect(revokedToken).toBe("rt_logout");

    const logoutUrl = new URL(navigatedUrl);
    expect(logoutUrl.origin + logoutUrl.pathname).toBe(`${ISSUER}/logout`);
    expect(logoutUrl.searchParams.get("client_id")).toBe(CLIENT_ID);
    expect(logoutUrl.searchParams.get("post_logout_redirect_uri")).toBe(POST_LOGOUT_URI);
    expect(logoutUrl.searchParams.get("id_token_hint")).toBeTruthy();

    client.dispose();
  });
});
