import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { getFunctionName, type FunctionReference } from "convex/server";
import { ConvexError } from "convex/values";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConsentPage } from "./ConsentPage";

let authState = { isAuthenticated: true, isLoading: false };
let queryResolver: (name: string, args: unknown) => unknown = () => undefined;

const mockCompleteAuthorization = vi.fn();
const mockDenyAuthorization = vi.fn();
const mockSubmitSsoSessionForm = vi.fn();

vi.mock("convex/react", () => ({
  useConvexAuth: () => authState,
  useQuery: (ref: FunctionReference<"query">, args: unknown) => {
    if (args === "skip") return undefined;
    return queryResolver(getFunctionName(ref), args);
  },
  useMutation: (ref: FunctionReference<"mutation">) => {
    const name = getFunctionName(ref);
    if (name === "oidc/authorize:completeAuthorization") return mockCompleteAuthorization;
    if (name === "oidc/authorize:denyAuthorization") return mockDenyAuthorization;
    return vi.fn();
  },
}));

vi.mock("../../lib/oidcFlow", async () => {
  const actual = await vi.importActual<typeof import("../../lib/oidcFlow")>("../../lib/oidcFlow");
  return {
    ...actual,
    submitSsoSessionForm: (...args: unknown[]) => mockSubmitSsoSessionForm(...args),
  };
});

beforeEach(() => {
  authState = { isAuthenticated: true, isLoading: false };
  queryResolver = (name) => {
    if (name === "auth:getCurrentSession") {
      return {
        sessionId: "s1",
        userId: "u1",
        email: "user@mmlo.app",
        authMethod: "emailPassword",
        mfaStatus: "verified",
        mfaPending: false,
      };
    }
    if (name === "oidc/authorize:getAuthRequest") {
      return {
        requestId: "req-1",
        tenantSlug: "tucano",
        tenantName: "Tucano",
        clientId: "gk_1",
        clientName: "MY·SHORT",
        clientLogoUrl: "https://myshort.mmlo.app/logo.svg",
        branding: { name: "Tucano", color: "#22D3EE", isCustomBrand: true },
        scopes: ["openid", "profile", "email"],
        isAuthenticated: true,
        mfaPending: false,
        consentGranted: false,
      };
    }
    return undefined;
  };
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("ConsentPage", () => {
  it("exibe nome, logo do client e escopos em linguagem simples e conclui ao permitir", async () => {
    mockCompleteAuthorization.mockResolvedValueOnce({
      status: "complete",
      redirectUrl: "https://myshort.mmlo.app/callback?code=c1&state=s1",
      handoffCode: "handoff-consent-1",
    });

    render(
      <MemoryRouter initialEntries={["/consent?auth_request=req-1&tenant=tucano"]}>
        <Routes>
          <Route path="/consent" element={<ConsentPage />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByText("MY·SHORT")).toBeInTheDocument();
    expect(screen.getByAltText("MY·SHORT")).toHaveAttribute(
      "src",
      "https://myshort.mmlo.app/logo.svg",
    );
    expect(screen.getByText("Identidade básica")).toBeInTheDocument();
    expect(screen.getByText("Perfil e permissões")).toBeInTheDocument();
    expect(screen.getByText("Endereço de e-mail")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /permitir/i }));

    await waitFor(() => {
      expect(mockCompleteAuthorization).toHaveBeenCalledWith({
        requestId: "req-1",
        approveConsent: true,
        browserBinding: expect.any(String),
      });
      expect(mockSubmitSsoSessionForm).toHaveBeenCalledWith("tucano", "handoff-consent-1");
    });
  });

  it("chama denyAuthorization ao clicar em Recusar", async () => {
    const assignSpy = vi.fn();
    Object.defineProperty(window, "location", {
      value: { ...window.location, assign: assignSpy },
      writable: true,
    });

    mockDenyAuthorization.mockResolvedValueOnce({
      redirectUrl: "https://myshort.mmlo.app/callback?error=access_denied&state=s1",
    });

    render(
      <MemoryRouter initialEntries={["/consent?auth_request=req-1&tenant=tucano"]}>
        <Routes>
          <Route path="/consent" element={<ConsentPage />} />
        </Routes>
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole("button", { name: /recusar/i }));

    await waitFor(() => {
      expect(mockDenyAuthorization).toHaveBeenCalledWith({ requestId: "req-1" });
      expect(assignSpy).toHaveBeenCalledWith(
        "https://myshort.mmlo.app/callback?error=access_denied&state=s1",
      );
    });
  });

  it("redireciona para /erro quando auth_request não existe ou expirou", async () => {
    queryResolver = (name) => {
      if (name === "auth:getCurrentSession") {
        return {
          sessionId: "s1",
          userId: "u1",
          email: "user@mmlo.app",
          authMethod: "emailPassword",
          mfaStatus: "verified",
          mfaPending: false,
        };
      }
      if (name === "oidc/authorize:getAuthRequest") return null;
      return undefined;
    };

    render(
      <MemoryRouter initialEntries={["/consent?auth_request=expirado"]}>
        <Routes>
          <Route path="/consent" element={<ConsentPage />} />
          <Route path="/erro" element={<div>Tela de Erro</div>} />
        </Routes>
      </MemoryRouter>,
    );

    expect(await screen.findByText("Tela de Erro")).toBeInTheDocument();
  });

  it("acesso negado ao permitir: abre a tela /erro do GateKey em vez de despejar o erro", async () => {
    mockCompleteAuthorization.mockResolvedValueOnce({
      status: "denied",
      reason: "USER_BLOCKED",
      redirectUrl: "https://myshort.mmlo.app/callback?error=access_denied&state=s1",
    });

    render(
      <MemoryRouter initialEntries={["/consent?auth_request=req-1&tenant=tucano"]}>
        <Routes>
          <Route path="/consent" element={<ConsentPage />} />
          <Route path="/erro" element={<div>Tela de Erro</div>} />
        </Routes>
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole("button", { name: /permitir/i }));
    expect(await screen.findByText("Tela de Erro")).toBeInTheDocument();
  });

  it("erro do servidor ao permitir vira frase amigável, sem JSON", async () => {
    mockCompleteAuthorization.mockRejectedValueOnce(
      new ConvexError({ code: "INVALID_AUTH_REQUEST", message: "x" }),
    );
    render(
      <MemoryRouter initialEntries={["/consent?auth_request=req-1&tenant=tucano"]}>
        <Routes>
          <Route path="/consent" element={<ConsentPage />} />
        </Routes>
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole("button", { name: /permitir/i }));
    expect(
      await screen.findByText("Este pedido de login venceu. Volte ao app e entre de novo."),
    ).toBeInTheDocument();
  });
});
