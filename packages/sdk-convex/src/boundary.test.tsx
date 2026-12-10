import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { GateKeyClient, GateKeyProvider } from "@gatekey/react";
import { useEffect } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GateKeyAccessBoundary, isGateKeyAccessError, useConvexAuthFromGateKey } from "./react";

const REVOKED = new Error(
  "[CONVEX Q(auth:loggedInUser)] Server Error\nUncaught GateKeyAuthError: Acesso revogado.",
);

function makeClient() {
  return new GateKeyClient({
    issuer: "https://auth.mmlo.app/t/mmlo",
    clientId: "gk_app",
    redirectUri: "https://app.mmlo.app/callback",
    silentSignIn: false,
    fetch: vi.fn(async () => new Response("no", { status: 400 })),
    onNavigate: () => {},
  });
}

describe("GateKeyAccessBoundary", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("reconhece os erros de acesso do servidor do app", () => {
    expect(isGateKeyAccessError(REVOKED)).toBe(true);
    expect(
      isGateKeyAccessError(new Error("Uncaught GateKeyAuthError: Autenticação obrigatória.")),
    ).toBe(true);
    expect(isGateKeyAccessError(new Error("Uncaught Error: link não encontrado"))).toBe(false);
  });

  it("acesso cortado: força a renovação e volta a renderizar o app", async () => {
    const client = makeClient();
    const refresh = vi.spyOn(client, "refresh");
    // Continua recusando até o boundary pedir a renovação.
    function Page() {
      if (refresh.mock.calls.length === 0) throw REVOKED;
      return <p>app de volta</p>;
    }
    vi.spyOn(console, "error").mockImplementation(() => {});

    render(
      <GateKeyProvider client={client} issuer="" clientId="" redirectUri="">
        <GateKeyAccessBoundary>
          <Page />
        </GateKeyAccessBoundary>
      </GateKeyProvider>,
    );

    await waitFor(() => expect(screen.getByText("app de volta")).toBeTruthy());
    expect(refresh).toHaveBeenCalled();
  });

  it("depois da renovação, o Convex recebe um fetchAccessToken novo e busca o token de novo", async () => {
    const client = makeClient();
    const refresh = vi.spyOn(client, "refresh").mockResolvedValue("novo-token");
    const seen: Array<ReturnType<typeof useConvexAuthFromGateKey>["fetchAccessToken"]> = [];
    function Probe() {
      const { fetchAccessToken } = useConvexAuthFromGateKey();
      // Só o que foi para a tela (render abortado por erro não conta).
      useEffect(() => {
        seen.push(fetchAccessToken);
      }, [fetchAccessToken]);
      return null;
    }
    function Page() {
      if (refresh.mock.calls.length === 0) throw REVOKED;
      return <p>app de volta</p>;
    }
    vi.spyOn(console, "error").mockImplementation(() => {});

    render(
      <GateKeyProvider client={client} issuer="" clientId="" redirectUri="">
        <Probe />
        <GateKeyAccessBoundary>
          <Page />
        </GateKeyAccessBoundary>
      </GateKeyProvider>,
    );

    await waitFor(() => expect(screen.getByText("app de volta")).toBeTruthy());
    // O Convex só refaz a autenticação (e troca o token que o websocket usa) quando a
    // identidade do fetchAccessToken muda; sem isso, a recusa se repetiria até o token vencer.
    expect(new Set(seen).size).toBeGreaterThan(1);
  });

  it("renovação que falha (acesso cortado) não troca o fetchAccessToken", async () => {
    const client = makeClient();
    const refresh = vi.spyOn(client, "refresh").mockResolvedValue(null);
    const seen: Array<ReturnType<typeof useConvexAuthFromGateKey>["fetchAccessToken"]> = [];
    function Probe() {
      const { fetchAccessToken } = useConvexAuthFromGateKey();
      // Só o que foi para a tela (render abortado por erro não conta).
      useEffect(() => {
        seen.push(fetchAccessToken);
      }, [fetchAccessToken]);
      return null;
    }
    function Page() {
      if (refresh.mock.calls.length === 0) throw REVOKED;
      return <p>app de volta</p>;
    }
    vi.spyOn(console, "error").mockImplementation(() => {});

    render(
      <GateKeyProvider client={client} issuer="" clientId="" redirectUri="">
        <Probe />
        <GateKeyAccessBoundary>
          <Page />
        </GateKeyAccessBoundary>
      </GateKeyProvider>,
    );

    await waitFor(() => expect(screen.getByText("app de volta")).toBeTruthy());
    expect(new Set(seen).size).toBe(1);
  });

  it("outros erros passam adiante", () => {
    const client = makeClient();
    function Page(): never {
      throw new Error("Uncaught Error: outro problema");
    }
    vi.spyOn(console, "error").mockImplementation(() => {});

    expect(() =>
      render(
        <GateKeyProvider client={client} issuer="" clientId="" redirectUri="">
          <GateKeyAccessBoundary>
            <Page />
          </GateKeyAccessBoundary>
        </GateKeyProvider>,
      ),
    ).toThrow(/outro problema/);
  });
});
