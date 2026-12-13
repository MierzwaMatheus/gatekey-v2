import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { exportJWK, generateKeyPair, SignJWT, type JSONWebKeySet } from "jose";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { GateKeyClient } from "./client";
import { GateKeyProvider, RequireAccess, useAccess, useGateKey } from "./index";

const ISSUER = "https://auth.mmlo.app/t/mmlo";
const CLIENT_ID = "gk_react_app";
const REDIRECT_URI = "https://app.mmlo.app/callback";

describe("GateKeyProvider, hooks e RequireAccess", () => {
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
    cleanup();
    vi.restoreAllMocks();
  });

  async function buildAuthenticatedClient() {
    let navigated = "";
    const customFetch: typeof fetch = vi.fn(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === `${ISSUER}/jwks`) {
        return new Response(JSON.stringify(jwks), { status: 200 });
      }
      if (url === `${ISSUER}/token`) {
        const nonce = new URL(navigated).searchParams.get("nonce")!;
        const now = Math.floor(Date.now() / 1000);
        const accessToken = await new SignJWT({
          iss: ISSUER,
          aud: CLIENT_ID,
          sub: "u_alice",
          gv: 4,
          access: {
            profiles: ["gerente"],
            permissions: ["pedidos:ler", "pedidos:escrever", "pode_estornar"],
          },
          roles: ["gerente"],
          grants: [
            {
              profile: "gerente",
              permissions: ["pedidos:ler", "pedidos:escrever", "pode_estornar"],
              dimensions: { unidade: { id: "loja-sp", name: "Loja SP" } },
            },
          ],
          profile: { email: "alice@mmlo.app", email_verified: true, name: "Alice" },
        })
          .setProtectedHeader({ alg: "RS256", kid: "k1", typ: "at+jwt" })
          .setIssuedAt(now)
          .setExpirationTime(now + 300)
          .sign(privateKey);

        const idToken = await new SignJWT({
          iss: ISSUER,
          aud: CLIENT_ID,
          sub: "u_alice",
          nonce,
          email: "alice@mmlo.app",
          email_verified: true,
          name: "Alice",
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
            refresh_token: "rt_react",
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
    await client.handleCallback(`${REDIRECT_URI}?code=code_1&state=${state}`);
    return client;
  }

  it("expõe status, user, accessToken em useGateKey() e can() em useAccess()", async () => {
    const client = await buildAuthenticatedClient();

    function StatusView() {
      const { status, user, accessToken } = useGateKey();
      const { can, roles, hasPermission } = useAccess();
      return (
        <div>
          <span data-testid="status">{status}</span>
          <span data-testid="email">{user?.email}</span>
          <span data-testid="has-token">{accessToken ? "yes" : "no"}</span>
          <span data-testid="roles">{roles.join(",")}</span>
          <span data-testid="has-estornar">{String(hasPermission("pode_estornar"))}</span>
          <span data-testid="has-fechar">{String(hasPermission("financeiro:fechar"))}</span>
          <span data-testid="can-sp">
            {String(
              can("gerente", { permission: "pedidos:escrever", dimension: { unidade: "loja-sp" } }),
            )}
          </span>
          <span data-testid="can-rj">
            {String(
              can("gerente", { permission: "pedidos:escrever", dimension: { unidade: "loja-rj" } }),
            )}
          </span>
        </div>
      );
    }

    render(
      <GateKeyProvider
        issuer={ISSUER}
        clientId={CLIENT_ID}
        redirectUri={REDIRECT_URI}
        client={client}
      >
        <StatusView />
      </GateKeyProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("status")).toHaveTextContent("authenticated");
    });
    expect(screen.getByTestId("email")).toHaveTextContent("alice@mmlo.app");
    expect(screen.getByTestId("has-token")).toHaveTextContent("yes");
    expect(screen.getByTestId("roles")).toHaveTextContent("gerente");
    expect(screen.getByTestId("has-estornar")).toHaveTextContent("true");
    expect(screen.getByTestId("has-fechar")).toHaveTextContent("false");
    expect(screen.getByTestId("can-sp")).toHaveTextContent("true");
    expect(screen.getByTestId("can-rj")).toHaveTextContent("false");

    client.dispose();
  });

  it("renderiza children ou fallback no <RequireAccess> conforme grants e dimensões", async () => {
    const client = await buildAuthenticatedClient();

    render(
      <GateKeyProvider
        issuer={ISSUER}
        clientId={CLIENT_ID}
        redirectUri={REDIRECT_URI}
        client={client}
      >
        <RequireAccess
          profile="gerente"
          permission="pedidos:escrever"
          dimension={{ unidade: "loja-sp" }}
          fallback={<span>negado-sp</span>}
        >
          <span>permitido-sp</span>
        </RequireAccess>
        <RequireAccess
          profile="gerente"
          permission="pedidos:escrever"
          dimension={{ unidade: "loja-rj" }}
          fallback={<span>negado-rj</span>}
        >
          <span>permitido-rj</span>
        </RequireAccess>
      </GateKeyProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText("permitido-sp")).toBeInTheDocument();
    });
    expect(screen.getByText("negado-rj")).toBeInTheDocument();
    expect(screen.queryByText("permitido-rj")).not.toBeInTheDocument();

    client.dispose();
  });
});
