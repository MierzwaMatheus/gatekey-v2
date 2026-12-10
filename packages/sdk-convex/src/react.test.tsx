import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { GateKeyClient, GateKeyProvider } from "@gatekey/react";
import { exportJWK, generateKeyPair, SignJWT, type JSONWebKeySet } from "jose";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { useConvexAuthFromGateKey } from "./react";

const ISSUER = "https://auth.mmlo.app/t/mmlo";
const CLIENT_ID = "gk_convex_app";
const REDIRECT_URI = "https://app.mmlo.app/callback";

describe("useConvexAuthFromGateKey", () => {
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

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("entrega isLoading, isAuthenticated e fetchAccessToken compatível com ConvexProviderWithAuth", async () => {
    let navigated = "";
    let tokenVersion = 0;

    const customFetch: typeof fetch = vi.fn(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === `${ISSUER}/jwks`) {
        return new Response(JSON.stringify(jwks), { status: 200 });
      }
      if (url === `${ISSUER}/token`) {
        tokenVersion += 1;
        const now = Math.floor(Date.now() / 1000);
        const nonce =
          tokenVersion === 1
            ? (new URL(navigated).searchParams.get("nonce") ?? undefined)
            : undefined;

        const accessToken = await new SignJWT({
          iss: ISSUER,
          aud: CLIENT_ID,
          sub: "user_convex",
          gv: tokenVersion,
          access: { profiles: ["membro"], scopes: [], modifiers: [] },
          roles: ["membro"],
          grants: [],
        })
          .setProtectedHeader({ alg: "RS256", kid: "k1", typ: "at+jwt" })
          .setIssuedAt(now)
          .setExpirationTime(now + 300)
          .sign(privateKey);

        const idToken = await new SignJWT({
          iss: ISSUER,
          aud: CLIENT_ID,
          sub: "user_convex",
          ...(nonce ? { nonce } : {}),
        })
          .setProtectedHeader({ alg: "RS256", kid: "k1" })
          .setIssuedAt(now)
          .setExpirationTime(now + 300)
          .sign(privateKey);

        return new Response(
          JSON.stringify({
            token_type: "Bearer",
            expires_in: 300,
            access_token: accessToken,
            id_token: idToken,
            refresh_token: `rt_${tokenVersion}`,
          }),
          { status: 200 },
        );
      }
      return new Response("not found", { status: 404 });
    });

    const client = new GateKeyClient({
      issuer: ISSUER,
      clientId: CLIENT_ID,
      redirectUri: REDIRECT_URI,
      fetch: customFetch,
      onNavigate: (url) => {
        navigated = url;
      },
    });

    await client.login();
    const state = new URL(navigated).searchParams.get("state")!;
    await client.handleCallback(`${REDIRECT_URI}?code=c1&state=${state}`);

    let capturedAuth: ReturnType<typeof useConvexAuthFromGateKey> | null = null;

    function BridgeProbe() {
      const auth = useConvexAuthFromGateKey();
      capturedAuth = auth;
      return <span data-testid="auth-ready">{String(auth.isAuthenticated)}</span>;
    }

    render(
      <GateKeyProvider
        issuer={ISSUER}
        clientId={CLIENT_ID}
        redirectUri={REDIRECT_URI}
        client={client}
      >
        <BridgeProbe />
      </GateKeyProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("auth-ready").textContent).toBe("true");
    });

    expect(capturedAuth).not.toBeNull();
    expect(capturedAuth!.isLoading).toBe(false);

    const token1 = await capturedAuth!.fetchAccessToken({ forceRefreshToken: false });
    expect(token1).toBe(client.getSnapshot().accessToken);

    const token2 = await capturedAuth!.fetchAccessToken({ forceRefreshToken: true });
    expect(token2).toBeTruthy();
    expect(token2).not.toBe(token1);
    expect(tokenVersion).toBe(2);

    client.dispose();
  });
});
