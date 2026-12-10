import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { getFunctionName, type FunctionReference } from "convex/server";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConnectPage } from "./ConnectPage";

let queryResolver: (name: string, args: unknown) => unknown = () => undefined;
const mockAuthorize = vi.fn();
const mockAssign = vi.fn();

vi.mock("convex/react", () => ({
  useConvexAuth: () => ({ isAuthenticated: true, isLoading: false }),
  useQuery: (ref: FunctionReference<"query">, args: unknown) => {
    if (args === "skip") return undefined;
    return queryResolver(getFunctionName(ref), args);
  },
  useAction: () => mockAuthorize,
}));

const session = {
  sessionId: "s1",
  userId: "u1",
  email: "root@mmlo.app",
  authMethod: "emailPassword",
  mfaStatus: "verified",
  mfaPending: false,
};

function renderAt(url: string) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route path="/connect" element={<ConnectPage onRedirect={mockAssign} />} />
        <Route path="/login" element={<div>Tela de login</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  queryResolver = (name) => {
    if (name === "auth:getCurrentSession") return session;
    if (name === "mcp:getAuthRequest") {
      return {
        clientName: "Claude Code",
        redirectUri: "http://127.0.0.1:33418/callback",
        scopes: [
          { name: "admin:read", description: "Consultar tenants" },
          { name: "admin:write", description: "Criar e alterar tenants" },
        ],
        status: "pending",
      };
    }
    return undefined;
  };
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("ConnectPage (/connect do MCP)", () => {
  it("mostra quem pede acesso e os escopos", () => {
    renderAt("/connect?request=req-1");
    expect(screen.getByText("Claude Code")).toBeInTheDocument();
    expect(screen.getByText("Consultar tenants")).toBeInTheDocument();
    expect(screen.getByText("Criar e alterar tenants")).toBeInTheDocument();
  });

  it("permitir autoriza e volta para o agente", async () => {
    mockAuthorize.mockResolvedValueOnce({ redirectUrl: "http://127.0.0.1:33418/callback?code=x" });
    renderAt("/connect?request=req-1");
    fireEvent.click(screen.getByRole("button", { name: /permitir/i }));
    await waitFor(() =>
      expect(mockAuthorize).toHaveBeenCalledWith({ requestId: "req-1", approve: true }),
    );
    expect(mockAssign).toHaveBeenCalledWith("http://127.0.0.1:33418/callback?code=x");
  });

  it("recusar nega e volta para o agente", async () => {
    mockAuthorize.mockResolvedValueOnce({ redirectUrl: "http://127.0.0.1:33418/callback?error=x" });
    renderAt("/connect?request=req-1");
    fireEvent.click(screen.getByRole("button", { name: /recusar/i }));
    await waitFor(() =>
      expect(mockAuthorize).toHaveBeenCalledWith({ requestId: "req-1", approve: false }),
    );
  });

  it("sem pedido ou pedido já usado mostra erro", () => {
    queryResolver = (name) => (name === "auth:getCurrentSession" ? session : null);
    renderAt("/connect?request=req-velho");
    expect(screen.getByText(/pedido de conexão inválido ou expirado/i)).toBeInTheDocument();
  });
});
