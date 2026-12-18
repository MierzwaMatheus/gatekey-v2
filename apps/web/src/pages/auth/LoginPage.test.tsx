import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor, act } from "@testing-library/react";
import { getFunctionName, type FunctionReference } from "convex/server";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LoginPage } from "./LoginPage";
import { setLoginNotice } from "../../lib/loginNotice";

let authState = { isAuthenticated: false, isLoading: false };
let queryResolver: (name: string, args: unknown) => unknown = () => undefined;

const mockSignIn = vi.fn();
const mockSetSession = vi.fn();
const mockCompleteAuthorization = vi.fn();
const mockStartPasskeySignIn = vi.fn();
const mockFinishPasskeySignIn = vi.fn();
const mockAuthenticatePasskeyWithBrowser = vi.fn();
const mockSubmitSsoSessionForm = vi.fn();
const mockGoogleSignIn = vi.fn();

vi.mock("convex/react", () => ({
  useConvexAuth: () => authState,
  useQuery: (ref: FunctionReference<"query">, args: unknown) => {
    if (args === "skip") return undefined;
    return queryResolver(getFunctionName(ref), args);
  },
  useMutation: (ref: FunctionReference<"mutation">) => {
    const name = getFunctionName(ref);
    if (name === "oidc/authorize:completeAuthorization") return mockCompleteAuthorization;
    if (name === "auth:startPasskeySignIn") return mockStartPasskeySignIn;
    if (name === "auth:finishPasskeySignIn") return mockFinishPasskeySignIn;
    return vi.fn();
  },
}));

vi.mock("@convex-dev/auth/react", () => ({
  useAuthActions: () => ({
    setSession: mockSetSession,
    signOut: vi.fn(),
  }),
}));

vi.mock("@convex-dev/auth/methods/email-password/react", () => ({
  useSignInWithEmailPassword: () => ({
    signIn: mockSignIn,
    pending: false,
  }),
}));

vi.mock("@convex-dev/auth/methods/google/react", () => ({
  useSignInWithGoogle: () => ({ signIn: mockGoogleSignIn }),
}));

vi.mock("@convex-dev/auth/methods/oauth/react", () => ({
  useOauth: () => ({ flowError: null }),
}));

vi.mock("../../lib/webauthn", () => ({
  authenticatePasskeyWithBrowser: (...args: unknown[]) =>
    mockAuthenticatePasskeyWithBrowser(...args),
}));

vi.mock("../../lib/oidcFlow", async () => {
  const actual = await vi.importActual<typeof import("../../lib/oidcFlow")>("../../lib/oidcFlow");
  return {
    ...actual,
    submitSsoSessionForm: (...args: unknown[]) => mockSubmitSsoSessionForm(...args),
  };
});

beforeEach(() => {
  authState = { isAuthenticated: false, isLoading: false };
  queryResolver = () => undefined;
});

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  vi.clearAllMocks();
});

const errosVistos: string[] = [];
function ErroRota() {
  const loc = useLocation();
  errosVistos.push(loc.search);
  return <div>Erro: {loc.search}</div>;
}

describe("LoginPage", () => {
  it("avisa que a conta foi excluída (#29)", () => {
    render(
      <MemoryRouter initialEntries={["/login?conta=excluida"]}>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.getByRole("status")).toHaveTextContent("Sua conta foi excluída.");
  });

  it("mostra o aviso deixado por outra tela, mesmo se ele chegar depois de abrir o login", async () => {
    setLoginNotice("Antes de abrir.");
    render(
      <MemoryRouter initialEntries={["/login"]}>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(await screen.findByRole("alert")).toHaveTextContent("Antes de abrir.");

    act(() => setLoginNotice("Muitos códigos errados. Entre com a senha de novo."));
    expect(await screen.findByRole("alert")).toHaveTextContent("Muitos códigos errados");
  });

  it("autentica com e-mail e senha sem OIDC e exibe links para cadastro e esqueci a senha", async () => {
    mockSignIn.mockResolvedValueOnce({ status: "complete" });

    render(
      <MemoryRouter initialEntries={["/login"]}>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/admin" element={<div>Painel Admin</div>} />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByRole("link", { name: /esqueci a senha/i })).toHaveAttribute(
      "href",
      "/reset-password",
    );
    expect(screen.getByRole("link", { name: /criar conta/i })).toHaveAttribute("href", "/cadastro");

    fireEvent.change(screen.getByLabelText(/e-mail/i), {
      target: { value: "admin@mmlo.app" },
    });
    fireEvent.change(screen.getByLabelText(/^senha$/i), {
      target: { value: "segredo-123" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^entrar$/i }));

    await waitFor(() => {
      expect(mockSignIn).toHaveBeenCalledWith({
        email: "admin@mmlo.app",
        password: "segredo-123",
      });
    });
  });

  it("autentica com passkey e chama setSession com os tokens retornados", async () => {
    mockStartPasskeySignIn.mockResolvedValueOnce({
      success: true,
      options: { challenge: "abc", rpId: "localhost" },
    });
    mockAuthenticatePasskeyWithBrowser.mockResolvedValueOnce({
      id: "cred-1",
      rawId: "cred-1",
      type: "public-key",
      response: { clientDataJSON: "c", authenticatorData: "a", signature: "s" },
      clientExtensionResults: {},
    });
    mockFinishPasskeySignIn.mockResolvedValueOnce({
      status: "complete",
      tokens: { token: "jwt-1", refreshToken: "ref-1" },
    });

    render(
      <MemoryRouter initialEntries={["/login"]}>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
        </Routes>
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole("button", { name: /entrar com passkey/i }));

    await waitFor(() => {
      expect(mockStartPasskeySignIn).toHaveBeenCalledWith({});
      expect(mockAuthenticatePasskeyWithBrowser).toHaveBeenCalled();
      expect(mockFinishPasskeySignIn).toHaveBeenCalled();
      expect(mockSetSession).toHaveBeenCalledWith({ token: "jwt-1", refreshToken: "ref-1" });
    });
  });

  it("app que exige MFA (#30): leva ao cadastro do MFA sem concluir o pedido", async () => {
    authState = { isAuthenticated: true, isLoading: false };
    queryResolver = (name) => {
      if (name === "auth:getCurrentSession") {
        return {
          sessionId: "s1",
          userId: "u1",
          email: "ana@mmlo.app",
          authMethod: "emailPassword",
          mfaStatus: "not_required",
          mfaPending: false,
        };
      }
      if (name === "oidc/authorize:getAuthRequest") {
        return {
          requestId: "req-1",
          tenantSlug: "tucano",
          tenantName: "Tucano",
          clientId: "gk_1",
          clientName: "Financeiro",
          branding: { name: "Tucano", color: "#22D3EE", isCustomBrand: true },
          scopes: ["openid"],
          isAuthenticated: true,
          mfaPending: false,
          appMfaRequired: true,
          consentGranted: true,
        };
      }
      return undefined;
    };

    function EnrollProbe() {
      const state = useLocation().state as { authRequestId?: string; appName?: string };
      return (
        <div>
          Cadastrar MFA {state?.authRequestId} {state?.appName}
        </div>
      );
    }

    render(
      <MemoryRouter initialEntries={["/login?auth_request=req-1&tenant=tucano"]}>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/mfa/cadastrar" element={<EnrollProbe />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(await screen.findByText("Cadastrar MFA req-1 Financeiro")).toBeInTheDocument();
    expect(mockCompleteAuthorization).not.toHaveBeenCalled();
  });

  it("redireciona para /mfa/verificar quando sessão autenticada exige MFA", async () => {
    authState = { isAuthenticated: true, isLoading: false };
    queryResolver = (name) => {
      if (name === "auth:getCurrentSession") {
        return {
          sessionId: "s1",
          userId: "u1",
          email: "user@mmlo.app",
          authMethod: "emailPassword",
          mfaStatus: "pending",
          mfaPending: true,
        };
      }
      return undefined;
    };

    render(
      <MemoryRouter initialEntries={["/login?auth_request=req-1&tenant=tucano"]}>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/mfa/verificar" element={<div>Verificar MFA</div>} />
        </Routes>
      </MemoryRouter>,
    );

    expect(await screen.findByText("Verificar MFA")).toBeInTheDocument();
  });

  it("conclui fluxo OIDC após login e envia form POST para /t/<slug>/session", async () => {
    authState = { isAuthenticated: true, isLoading: false };
    queryResolver = (name) => {
      if (name === "auth:getCurrentSession") {
        return {
          sessionId: "s1",
          userId: "u1",
          email: "user@mmlo.app",
          authMethod: "emailPasskey",
          mfaStatus: "not_required",
          mfaPending: false,
        };
      }
      if (name === "oidc/authorize:getAuthRequest") {
        return {
          requestId: "req-1",
          tenantSlug: "tucano",
          tenantName: "Tucano",
          clientId: "gk_1",
          clientName: "Tucano Web",
          branding: { name: "Tucano", color: "#22D3EE", isCustomBrand: true },
          scopes: ["openid"],
          isAuthenticated: true,
          mfaPending: false,
          consentGranted: true,
        };
      }
      return undefined;
    };
    mockCompleteAuthorization.mockResolvedValueOnce({
      status: "complete",
      redirectUrl: "https://tucano.mmlo.app/callback?code=c1&state=s1",
      handoffCode: "handoff-tok-123",
    });

    render(
      <MemoryRouter initialEntries={["/login?auth_request=req-1&tenant=tucano"]}>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(mockCompleteAuthorization).toHaveBeenCalledWith({
        requestId: "req-1",
        approveConsent: false,
        browserBinding: expect.any(String),
      });
      expect(mockSubmitSsoSessionForm).toHaveBeenCalledWith("tucano", "handoff-tok-123");
    });
  });

  it("redireciona para /consent quando completeAuthorization retorna consent_required", async () => {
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
          requestId: "req-2",
          tenantSlug: "mmlo",
          tenantName: "MMLO",
          clientId: "gk_2",
          clientName: "MY·SHORT",
          scopes: ["openid", "profile"],
          isAuthenticated: true,
          mfaPending: false,
          consentGranted: false,
        };
      }
      return undefined;
    };
    mockCompleteAuthorization.mockResolvedValueOnce({
      status: "consent_required",
      requestId: "req-2",
    });

    render(
      <MemoryRouter initialEntries={["/login?auth_request=req-2&tenant=mmlo"]}>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/consent" element={<div>Tela Consentimento</div>} />
        </Routes>
      </MemoryRouter>,
    );

    expect(await screen.findByText("Tela Consentimento")).toBeInTheDocument();
  });

  it("conta sem acesso ao app vai para o erro com o motivo, mesmo que o pedido some antes da resposta", async () => {
    authState = { isAuthenticated: true, isLoading: false };
    let pedidoAtivo = true;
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
        if (!pedidoAtivo) return null;
        return {
          requestId: "req-3",
          tenantSlug: "mmlo",
          tenantName: "MMLO",
          clientId: "gk_3",
          clientName: "Portfólio",
          scopes: ["openid"],
          isAuthenticated: true,
          mfaPending: false,
          consentGranted: false,
        };
      }
      return undefined;
    };
    let responder: (v: unknown) => void = () => {};
    mockCompleteAuthorization.mockReturnValueOnce(
      new Promise((resolve) => {
        responder = resolve;
      }),
    );

    const arvore = () => (
      <MemoryRouter initialEntries={["/login?auth_request=req-3&tenant=mmlo"]}>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/erro" element={<ErroRota />} />
        </Routes>
      </MemoryRouter>
    );
    const { rerender } = render(arvore());
    await waitFor(() => expect(mockCompleteAuthorization).toHaveBeenCalled());

    // O servidor já marcou o pedido como recusado: a consulta reativa devolve null antes da resposta.
    pedidoAtivo = false;
    rerender(arvore());
    responder({
      status: "denied",
      reason: "NO_GRANT",
      redirectUrl: "http://app/cb?error=access_denied",
    });

    expect(await screen.findByText(/auth_request=req-3/)).toBeInTheDocument();
    // Nunca passa pelo erro genérico de "pedido expirado".
    expect(errosVistos.some((busca) => busca.includes("invalid_request"))).toBe(false);
  });

  it("não auto-completa quando authRequest exige reautenticação (prompt=login)", async () => {
    authState = { isAuthenticated: true, isLoading: false };
    queryResolver = (name) => {
      if (name === "auth:getCurrentSession") {
        return {
          sessionId: "s1",
          userId: "u1",
          email: "user@mmlo.app",
          authMethod: "emailPassword",
          mfaStatus: "not_required",
          mfaPending: false,
        };
      }
      if (name === "oidc/authorize:getAuthRequest") {
        return {
          requestId: "req-prompt-login",
          tenantSlug: "tucano",
          tenantName: "Tucano",
          clientId: "gk_1",
          clientName: "Tucano Web",
          scopes: ["openid"],
          isAuthenticated: true,
          mfaPending: false,
          consentGranted: true,
          requiresReauth: true,
        };
      }
      return undefined;
    };

    render(
      <MemoryRouter initialEntries={["/login?auth_request=req-prompt-login&tenant=tucano"]}>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(await screen.findByLabelText(/e-mail/i)).toBeInTheDocument();
    expect(mockCompleteAuthorization).not.toHaveBeenCalled();
  });

  it("aplica loginPage do client (título, subtítulo, aviso, oculta passkey/cadastro/reset e alterna senha)", async () => {
    authState = { isAuthenticated: false, isLoading: false };
    queryResolver = (name) => {
      if (name === "oidc/authorize:getAuthRequest") {
        return {
          requestId: "req-ramirez",
          tenantSlug: "ramirez",
          tenantName: "Ramirez Oficina",
          clientId: "ramirez-oficina",
          clientName: "Ramirez Oficina",
          branding: { name: "Ramirez Oficina", color: "#550910", isCustomBrand: true },
          signupMode: "invite",
          loginPage: {
            layout: "split",
            theme: "light",
            panelBg: "#550910",
            panelFg: "#f9f1dd",
            panelAccent: "#d2a350",
            title: "Entrar na Oficina",
            subtitle: "Gestão de ordens de serviço",
            tagline: "Mecânica, revisão e restauração para carros importados e clássicos.",
            noticeTitle: "Primeiro acesso?",
            noticeBody: "Use a senha temporária fornecida pelo administrador.",
            showPasskey: false,
            showResetPassword: false,
            showGateKeyBadge: false,
            showMmloFooter: false,
          },
          scopes: ["openid"],
          isAuthenticated: false,
          mfaPending: false,
          consentGranted: false,
        };
      }
      return undefined;
    };

    render(
      <MemoryRouter initialEntries={["/login?auth_request=req-ramirez&tenant=ramirez"]}>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(await screen.findByText("Entrar na Oficina")).toBeInTheDocument();
    expect(screen.getAllByText("Gestão de ordens de serviço").length).toBeGreaterThan(0);
    expect(
      screen.getByText("Mecânica, revisão e restauração para carros importados e clássicos."),
    ).toBeInTheDocument();
    expect(screen.getByText("Primeiro acesso?")).toBeInTheDocument();
    expect(
      screen.getByText(/Use a senha temporária fornecida pelo administrador/i),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /passkey/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /criar conta/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /esqueci a senha/i })).not.toBeInTheDocument();

    const passwordInput = screen.getByLabelText(/^senha$/i);
    expect(passwordInput).toHaveAttribute("type", "password");
    fireEvent.click(screen.getByRole("button", { name: /mostrar senha/i }));
    expect(passwordInput).toHaveAttribute("type", "text");
  });

  describe("login com Google (#28)", () => {
    const request = (googleEnabled: boolean) => ({
      requestId: "req-g",
      tenantSlug: "mmlo",
      tenantName: "MMLO",
      clientId: "gk_g",
      clientName: "Tucano",
      branding: { name: "MMLO", color: "#22D3EE", isCustomBrand: false },
      scopes: ["openid"],
      isAuthenticated: false,
      mfaPending: false,
      consentGranted: false,
      googleEnabled,
      requiresReauth: false,
    });

    function renderAt(url: string) {
      render(
        <MemoryRouter initialEntries={[url]}>
          <Routes>
            <Route path="/login" element={<LoginPage />} />
          </Routes>
        </MemoryRouter>,
      );
    }

    it("mostra o botão só no app que aceita Google e volta para a mesma URL", async () => {
      queryResolver = (name) =>
        name === "oidc/authorize:getAuthRequest" ? request(true) : undefined;
      mockGoogleSignIn.mockResolvedValueOnce({
        status: "redirect",
        redirect: new URL("https://g"),
      });
      renderAt("/login?auth_request=req-g&tenant=mmlo");
      fireEvent.click(screen.getByRole("button", { name: /entrar com google/i }));
      await waitFor(() => expect(mockGoogleSignIn).toHaveBeenCalledTimes(1));
      expect(mockGoogleSignIn.mock.calls[0]?.[0]).toHaveProperty("redirectTo");
    });

    it("não mostra o botão em app sem Google nem no login do painel", () => {
      queryResolver = (name) =>
        name === "oidc/authorize:getAuthRequest" ? request(false) : undefined;
      renderAt("/login?auth_request=req-g&tenant=mmlo");
      expect(screen.queryByRole("button", { name: /entrar com google/i })).toBeNull();
      cleanup();
      queryResolver = () => undefined;
      renderAt("/login");
      expect(screen.queryByRole("button", { name: /entrar com google/i })).toBeNull();
    });

    it("sessão do Google em app que não aceita: avisa e pede senha ou passkey", () => {
      authState = { isAuthenticated: true, isLoading: false };
      queryResolver = (name) => {
        if (name === "auth:getCurrentSession")
          return {
            sessionId: "s",
            authMethod: "google",
            mfaStatus: "not_required",
            mfaPending: false,
          };
        if (name === "oidc/authorize:getAuthRequest")
          return { ...request(false), isAuthenticated: true, requiresReauth: true };
        return undefined;
      };
      renderAt("/login?auth_request=req-g&tenant=mmlo");
      expect(screen.getByRole("status")).toHaveTextContent(/pede senha ou passkey/i);
      expect(mockCompleteAuthorization).not.toHaveBeenCalled();
    });
  });
});
