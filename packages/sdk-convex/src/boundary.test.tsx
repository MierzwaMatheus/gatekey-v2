import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { GateKeyClient, GateKeyProvider } from "@gatekey/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GateKeyAccessBoundary, isGateKeyAccessError } from "./react";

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
