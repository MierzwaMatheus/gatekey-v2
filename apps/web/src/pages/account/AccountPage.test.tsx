import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { getFunctionName, type FunctionReference } from "convex/server";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AccountPage } from "./AccountPage";

const mockNavigate = vi.fn();
const mockSignOut = vi.fn();
const mockMutationFn = vi.fn();
const mockActionFn = vi.fn();
const mockRegisterPasskey = vi.fn();
let queryResolver: (name: string) => unknown = () => undefined;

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
    return queryResolver(getFunctionName(ref));
  },
  useMutation: () => mockMutationFn,
  useAction: () => mockActionFn,
}));

vi.mock("@convex-dev/auth/methods/google/react", () => ({
  useSignInWithGoogle: () => ({ signIn: vi.fn() }),
}));

vi.mock("@convex-dev/auth/react", () => ({
  useAuthActions: () => ({ signOut: mockSignOut }),
}));

vi.mock("../../lib/webauthn", () => ({
  registerPasskeyWithBrowser: (...args: unknown[]) => mockRegisterPasskey(...args),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  queryResolver = () => undefined;
});

function setupDefaultQueries(overrides?: { totpEnabled?: boolean; backupCodesRemaining?: number }) {
  queryResolver = (name) => {
    if (name === "auth:getCurrentSession") {
      return {
        sessionId: "sess_1",
        userId: "user_1",
        email: "matheus@mmlo.app",
        authMethod: "emailPassword",
        mfaStatus: "verified",
        mfaPending: false,
      };
    }
    if (name === "mfa:status") {
      return {
        policy: "optional",
        totpEnabled: overrides?.totpEnabled ?? true,
        backupCodesRemaining: overrides?.backupCodesRemaining ?? 8,
        sessionMfaStatus: "verified",
      };
    }
    if (name === "auth:listPasskeys") {
      return [
        {
          passkeyId: "pk_1",
          name: "MacBook Pro",
          credentialId: "cred_1",
          createdAt: 1700000000000,
        },
      ];
    }
    if (name === "account/sessions:list") {
      return [
        {
          sessionId: "sess_1",
          creationTime: 1700000000000,
          lastRefreshedAt: 1700001000000,
          authMethod: "emailPassword",
          mfaStatus: "verified",
          isCurrent: true,
        },
        {
          sessionId: "sess_2",
          creationTime: 1699900000000,
          lastRefreshedAt: 1699901000000,
          authMethod: "emailPasskey",
          mfaStatus: "not_required",
          isCurrent: false,
        },
      ];
    }
    return undefined;
  };
}

describe("AccountPage (/conta)", () => {
  it("troca a senha e exibe erro quando senha atual é inválida", async () => {
    setupDefaultQueries();
    mockMutationFn.mockResolvedValueOnce({
      success: false,
      userError: { error: "INVALID_CREDENTIALS" },
    });

    render(
      <MemoryRouter initialEntries={["/conta"]}>
        <Routes>
          <Route path="/conta" element={<AccountPage />} />
        </Routes>
      </MemoryRouter>,
    );

    fireEvent.change(screen.getByLabelText(/senha atual/i), {
      target: { value: "errada" },
    });
    fireEvent.change(screen.getByLabelText(/nova senha/i), {
      target: { value: "nova-senha-segura-123" },
    });
    fireEvent.click(screen.getByRole("button", { name: /alterar senha/i }));

    expect(await screen.findByText(/senha atual incorreta/i)).toBeInTheDocument();
  });

  it("lista, adiciona, renomeia e remove passkeys", async () => {
    setupDefaultQueries();
    mockMutationFn
      .mockResolvedValueOnce({ success: true, options: { challenge: "abc" } }) // startPasskeyRegistration
      .mockResolvedValueOnce({ success: true, passkeyId: "pk_2" }) // finishPasskeyRegistration
      .mockResolvedValueOnce({ success: true }) // renamePasskey
      .mockResolvedValueOnce({ success: true }); // removePasskey
    mockRegisterPasskey.mockResolvedValueOnce({ id: "cred_2" });

    render(
      <MemoryRouter initialEntries={["/conta"]}>
        <Routes>
          <Route path="/conta" element={<AccountPage />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByText("MacBook Pro")).toBeInTheDocument();

    // Adicionar passkey
    fireEvent.change(screen.getByLabelText(/nome da nova passkey/i), {
      target: { value: "YubiKey" },
    });
    fireEvent.click(screen.getByRole("button", { name: /adicionar passkey/i }));

    await waitFor(() => {
      expect(mockRegisterPasskey).toHaveBeenCalledWith({ challenge: "abc" });
      expect(mockMutationFn).toHaveBeenCalledWith({
        response: { id: "cred_2" },
        name: "YubiKey",
      });
    });

    // Renomear passkey existente
    fireEvent.click(screen.getByRole("button", { name: /renomear/i }));
    fireEvent.change(screen.getByLabelText(/novo nome da passkey/i), {
      target: { value: "Work Laptop" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^salvar$/i }));

    await waitFor(() => {
      expect(mockMutationFn).toHaveBeenCalledWith({
        passkeyId: "pk_1",
        name: "Work Laptop",
      });
    });

    // Remover passkey existente
    fireEvent.click(screen.getByRole("button", { name: /remover/i }));

    await waitFor(() => {
      expect(mockMutationFn).toHaveBeenCalledWith({ passkeyId: "pk_1" });
    });
  });

  it("exibe status de MFA, regenera backup codes e desativa TOTP com código", async () => {
    setupDefaultQueries({ totpEnabled: true, backupCodesRemaining: 6 });
    mockActionFn
      .mockResolvedValueOnce({ backupCodes: ["11111-22222", "33333-44444"] })
      .mockResolvedValueOnce(null);

    render(
      <MemoryRouter initialEntries={["/conta"]}>
        <Routes>
          <Route path="/conta" element={<AccountPage />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByText(/6 códigos de recuperação restantes/i)).toBeInTheDocument();

    // Regenerar backup codes
    fireEvent.click(screen.getByRole("button", { name: /regenerar códigos/i }));
    expect(await screen.findByText("11111-22222")).toBeInTheDocument();

    // Desativar MFA
    fireEvent.click(screen.getByRole("button", { name: /desativar mfa/i }));
    fireEvent.change(screen.getByLabelText(/código para desativar/i), {
      target: { value: "123456" },
    });
    fireEvent.click(screen.getByRole("button", { name: /confirmar desativação/i }));

    await waitFor(() => {
      expect(mockActionFn).toHaveBeenCalledWith({ code: "123456" });
    });
  });

  it("lista sessões ativas, encerra outra sessão e permite sair de todos", async () => {
    setupDefaultQueries();
    mockMutationFn.mockResolvedValueOnce(true).mockResolvedValueOnce(2);

    render(
      <MemoryRouter initialEntries={["/conta"]}>
        <Routes>
          <Route path="/conta" element={<AccountPage />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByText(/sessão atual/i)).toBeInTheDocument();

    const revokeButtons = screen.getAllByRole("button", { name: /^encerrar$/i });
    expect(revokeButtons).toHaveLength(1);
    fireEvent.click(revokeButtons[0]!);

    await waitFor(() => {
      expect(mockMutationFn).toHaveBeenCalledWith({ sessionId: "sess_2" });
    });

    fireEvent.click(screen.getByRole("button", { name: /sair de todos/i }));
    await waitFor(() => {
      expect(mockMutationFn).toHaveBeenCalledWith({});
    });
  });
});
