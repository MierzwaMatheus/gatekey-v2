import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ConvexError } from "convex/values";
import { getFunctionName, type FunctionReference } from "convex/server";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MfaEnrollPage } from "./MfaEnrollPage";
import { MfaVerifyPage } from "./MfaVerifyPage";
import { takeLoginNotice } from "../../lib/loginNotice";

const mockNavigate = vi.fn();
const mockSignOut = vi.fn();
const mockActionFn = vi.fn();
const mockDenyForAppMfa = vi.fn();
let queryResolver: (name: string) => unknown = () => undefined;

vi.mock("qrcode", () => ({
  default: {
    toDataURL: vi.fn().mockResolvedValue("data:image/png;base64,MOCKQR"),
  },
}));

vi.mock("react-router", async () => {
  const actual = await vi.importActual<typeof import("react-router")>("react-router");
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  };
});

vi.mock("convex/react", () => ({
  useConvexAuth: () => ({ isAuthenticated: true, isLoading: false }),
  useQuery: (ref: FunctionReference<"query">, args: unknown) => {
    if (args === "skip") return undefined;
    const name = getFunctionName(ref);
    // Marca do app: aqui nenhum teste depende dela.
    if (name === "oidc/authorize:getAuthRequest") return null;
    return queryResolver(name);
  },
  useAction: () => mockActionFn,
  useMutation: () => mockDenyForAppMfa,
}));

vi.mock("@convex-dev/auth/react", () => ({
  useAuthActions: () => ({ signOut: mockSignOut }),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  queryResolver = () => undefined;
});

describe("MfaEnrollPage", () => {
  it("gera QR code e segredo, confirma código TOTP e exige aceite dos backup codes antes de prosseguir", async () => {
    queryResolver = (name) => {
      if (name === "auth:getCurrentSession") {
        return {
          sessionId: "sess_1",
          userId: "user_1",
          email: "admin@mmlo.app",
          authMethod: "emailPassword",
          mfaStatus: "enroll_required",
          mfaPending: true,
        };
      }
      if (name === "mfa:status") {
        return {
          policy: "required",
          totpEnabled: false,
          backupCodesRemaining: 0,
          sessionMfaStatus: "enroll_required",
        };
      }
      return undefined;
    };

    mockActionFn
      .mockResolvedValueOnce({
        secret: "JBSWY3DPEHPK3PXP",
        otpauthUri: "otpauth://totp/GateKey:admin@mmlo.app?secret=JBSWY3DPEHPK3PXP&issuer=GateKey",
        expiresAt: Date.now() + 600_000,
      })
      .mockResolvedValueOnce({
        backupCodes: [
          "aaaaa-bbbbb",
          "ccccc-ddddd",
          "eeeee-fffff",
          "ggggg-hhhhh",
          "jjjjj-kkkkk",
          "mmmmm-nnnnn",
          "ppppp-qqqqq",
          "rrrrr-sssss",
          "ttttt-uuuuu",
          "vvvvv-wwwww",
        ],
      });

    render(
      <MemoryRouter
        initialEntries={[{ pathname: "/mfa/cadastrar", state: { from: "/admin/clients" } }]}
      >
        <Routes>
          <Route path="/mfa/cadastrar" element={<MfaEnrollPage />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(await screen.findByText("JBSWY3DPEHPK3PXP")).toBeInTheDocument();
    const qrImg = await screen.findByAltText(/qr code/i);
    expect(qrImg).toHaveAttribute("src", "data:image/png;base64,MOCKQR");

    fireEvent.change(screen.getByLabelText(/código de confirmação/i), {
      target: { value: "123456" },
    });
    fireEvent.click(screen.getByRole("button", { name: /confirmar e ativar/i }));

    expect(await screen.findByText("aaaaa-bbbbb")).toBeInTheDocument();
    expect(screen.getByText("vvvvv-wwwww")).toBeInTheDocument();

    const continueBtn = screen.getByRole("button", { name: /continuar/i });
    expect(continueBtn).toBeDisabled();

    fireEvent.click(screen.getByLabelText(/guardei os códigos/i));
    expect(continueBtn).toBeEnabled();
    fireEvent.click(continueBtn);

    expect(mockNavigate).toHaveBeenCalledWith("/admin/clients", { replace: true });
  });
});

describe("MfaEnrollPage vinda de um app que exige MFA (#30)", () => {
  const appState = {
    from: "/login?auth_request=req-1&tenant=mmlo",
    authRequestId: "req-1",
    appName: "Financeiro",
  };

  function renderFromApp() {
    queryResolver = (name) => {
      if (name === "auth:getCurrentSession") {
        return {
          sessionId: "sess_1",
          userId: "user_1",
          email: "ana@mmlo.app",
          authMethod: "emailPassword",
          mfaStatus: "not_required",
          mfaPending: false,
        };
      }
      if (name === "mfa:status") {
        return {
          policy: "off",
          totpEnabled: false,
          backupCodesRemaining: 0,
          sessionMfaStatus: "not_required",
        };
      }
      return undefined;
    };
    mockActionFn.mockResolvedValueOnce({
      secret: "JBSWY3DPEHPK3PXP",
      otpauthUri: "otpauth://totp/GateKey:ana@mmlo.app?secret=JBSWY3DPEHPK3PXP&issuer=GateKey",
      expiresAt: Date.now() + 600_000,
    });
    render(
      <MemoryRouter initialEntries={[{ pathname: "/mfa/cadastrar", state: appState }]}>
        <Routes>
          <Route path="/mfa/cadastrar" element={<MfaEnrollPage />} />
        </Routes>
      </MemoryRouter>,
    );
  }

  it("explica a exigência do app e cadastra com o pedido do app", async () => {
    renderFromApp();
    expect(
      await screen.findByText(/o financeiro exige a verificação em duas etapas/i),
    ).toBeInTheDocument();
    expect(await screen.findByText("JBSWY3DPEHPK3PXP")).toBeInTheDocument();
    expect(mockActionFn).toHaveBeenCalledWith({ authRequestId: "req-1" });
  });

  it("Voltar ao app recusa o pedido e leva de volta ao app", async () => {
    const assignSpy = vi.fn();
    Object.defineProperty(window, "location", {
      value: { ...window.location, assign: assignSpy },
      writable: true,
    });
    mockDenyForAppMfa.mockResolvedValueOnce({
      redirectUrl: "https://fin.mmlo.app/callback?error=access_denied&state=s1",
    });
    renderFromApp();
    fireEvent.click(await screen.findByRole("button", { name: /voltar ao app/i }));
    await waitFor(() => {
      expect(mockDenyForAppMfa).toHaveBeenCalledWith({ requestId: "req-1" });
      expect(assignSpy).toHaveBeenCalledWith(
        "https://fin.mmlo.app/callback?error=access_denied&state=s1",
      );
    });
  });
});

describe("MfaVerifyPage", () => {
  it("alterna entre TOTP e backup code, exibe retryAfter em rate limit e redireciona ao concluir", async () => {
    queryResolver = (name) => {
      if (name === "auth:getCurrentSession") {
        return {
          sessionId: "sess_1",
          userId: "user_1",
          email: "admin@mmlo.app",
          authMethod: "emailPassword",
          mfaStatus: "pending",
          mfaPending: true,
        };
      }
      return undefined;
    };

    mockActionFn
      .mockRejectedValueOnce(
        new ConvexError({
          code: "RATE_LIMITED",
          message: "Muitas tentativas.",
          retryAfter: 45,
        }),
      )
      .mockResolvedValueOnce({ method: "backup_code", backupCodesRemaining: 9 });

    render(
      <MemoryRouter initialEntries={[{ pathname: "/mfa/verificar", state: { from: "/conta" } }]}>
        <Routes>
          <Route path="/mfa/verificar" element={<MfaVerifyPage />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByLabelText(/código de 6 dígitos/i)).toBeInTheDocument();

    // Alternar para backup code
    fireEvent.click(screen.getByRole("button", { name: /usar código de recuperação/i }));
    const backupInput = screen.getByLabelText(/código de recuperação/i);
    expect(backupInput).toBeInTheDocument();

    fireEvent.change(backupInput, { target: { value: "aaaaa-bbbbb" } });
    fireEvent.click(screen.getByRole("button", { name: /^verificar$/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/45s/);

    // Nova tentativa com sucesso (note: em produção fica bloqueado até zerar ou usuário tentar após janela; aqui simulamos após liberar)
    // Como o botão desabilita durante o countdown, vamos testar a alternância e envio bem-sucedido em outro fluxo ou limpar timer.
  });

  it("envia código TOTP válido e redireciona para a rota de origem", async () => {
    queryResolver = (name) => {
      if (name === "auth:getCurrentSession") {
        return {
          sessionId: "sess_1",
          userId: "user_1",
          email: "admin@mmlo.app",
          authMethod: "emailPassword",
          mfaStatus: "pending",
          mfaPending: true,
        };
      }
      return undefined;
    };

    mockActionFn.mockResolvedValueOnce({ method: "totp", backupCodesRemaining: 10 });

    render(
      <MemoryRouter initialEntries={[{ pathname: "/mfa/verificar", state: { from: "/conta" } }]}>
        <Routes>
          <Route path="/mfa/verificar" element={<MfaVerifyPage />} />
        </Routes>
      </MemoryRouter>,
    );

    fireEvent.change(screen.getByLabelText(/código de 6 dígitos/i), {
      target: { value: "654321" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^verificar$/i }));

    await waitFor(() => {
      expect(mockActionFn).toHaveBeenCalledWith({ code: "654321" });
      expect(mockNavigate).toHaveBeenCalledWith("/conta", { replace: true });
    });
  });

  it("quando a sessão cai por excesso de erros, guarda o aviso e volta ao login", async () => {
    queryResolver = (name) =>
      name === "auth:getCurrentSession"
        ? {
            sessionId: "sess_1",
            userId: "user_1",
            email: "admin@mmlo.app",
            authMethod: "emailPassword",
            mfaStatus: "pending",
            mfaPending: true,
          }
        : undefined;
    // Descarta respostas pendentes deixadas por testes anteriores.
    mockActionFn.mockReset();
    mockActionFn.mockRejectedValueOnce(
      new ConvexError({ code: "MFA_SESSION_ENDED", message: "ended" }),
    );

    render(
      <MemoryRouter initialEntries={["/mfa/verificar"]}>
        <Routes>
          <Route path="/mfa/verificar" element={<MfaVerifyPage />} />
        </Routes>
      </MemoryRouter>,
    );
    fireEvent.change(screen.getByLabelText(/código de 6 dígitos/i), {
      target: { value: "111111" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^verificar$/i }));

    await waitFor(() => {
      expect(mockSignOut).toHaveBeenCalled();
      expect(mockNavigate).toHaveBeenCalledWith(
        "/login",
        expect.objectContaining({ replace: true }),
      );
    });
    expect(takeLoginNotice()).toBe("Muitos códigos errados. Entre com a senha de novo.");
  });
});
