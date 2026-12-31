import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConfirmEmailChangePage } from "./ConfirmEmailChangePage";
import { ResetPasswordPage } from "./ResetPasswordPage";
import { SignUpPage } from "./SignUpPage";
import { ValidateEmailPage } from "./ValidateEmailPage";

const mockSignUp = vi.fn();
const mockStartPasswordRecovery = vi.fn();
const mockCompletePasswordRecovery = vi.fn();

let validateEmailState: unknown = { status: "loading" };
let confirmEmailState: unknown = { status: "loading" };
let recoveryState: unknown = { status: "loading" };

vi.mock("convex/react", () => ({ useQuery: () => null }));

vi.mock("@convex-dev/auth/methods/email-password/react", () => ({
  useSignUpWithEmailPassword: () => ({
    signUp: mockSignUp,
    pending: false,
  }),
  useCompleteSignUpWithEmailPassword: () => validateEmailState,
  useStartPasswordRecovery: () => ({
    startPasswordRecovery: mockStartPasswordRecovery,
    pending: false,
  }),
  useCompletePasswordRecovery: () => recoveryState,
  useCompleteChangeEmail: () => confirmEmailState,
}));

beforeEach(() => {
  validateEmailState = { status: "loading" };
  confirmEmailState = { status: "loading" };
  recoveryState = { status: "loading" };
});

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  vi.clearAllMocks();
});

describe("AuthFlowPages", () => {
  it("SignUpPage cria conta e instrui usuário a abrir link de verificação", async () => {
    mockSignUp.mockResolvedValueOnce({ success: true });

    render(
      <MemoryRouter initialEntries={["/cadastro"]}>
        <SignUpPage />
      </MemoryRouter>,
    );

    fireEvent.change(screen.getByLabelText(/e-mail/i), {
      target: { value: "novo@mmlo.app" },
    });
    fireEvent.change(screen.getByLabelText(/^senha$/i), {
      target: { value: "senha-forte-123" },
    });
    fireEvent.change(screen.getByLabelText(/confirmar senha/i), {
      target: { value: "senha-forte-123" },
    });
    fireEvent.click(screen.getByRole("button", { name: /criar conta/i }));

    await waitFor(() => {
      expect(mockSignUp).toHaveBeenCalledWith({
        email: "novo@mmlo.app",
        password: "senha-forte-123",
      });
    });
    expect(await screen.findByText(/novo@mmlo\.app/i)).toBeInTheDocument();
  });

  it("ValidateEmailPage conclui verificação e retoma auth_request se existir", async () => {
    sessionStorage.setItem(
      "gk_pending_auth_request",
      JSON.stringify({ requestId: "req-99", tenant: "tucano" }),
    );
    validateEmailState = { status: "complete" };

    render(
      <MemoryRouter initialEntries={["/validate-email?code=code-abc"]}>
        <Routes>
          <Route path="/validate-email" element={<ValidateEmailPage />} />
          <Route path="/login" element={<div>Login Retomado</div>} />
        </Routes>
      </MemoryRouter>,
    );

    expect(await screen.findByText("Login Retomado")).toBeInTheDocument();
  });

  it("ResetPasswordPage envia link de recuperação quando sem ?code e redefine senha quando com ?code", async () => {
    mockStartPasswordRecovery.mockResolvedValueOnce({
      success: true,
      sentTo: "user@mmlo.app",
    });

    const { unmount } = render(
      <MemoryRouter initialEntries={["/reset-password"]}>
        <ResetPasswordPage />
      </MemoryRouter>,
    );

    fireEvent.change(screen.getByLabelText(/e-mail/i), {
      target: { value: "user@mmlo.app" },
    });
    fireEvent.click(screen.getByRole("button", { name: /enviar link/i }));

    expect(await screen.findByText(/user@mmlo\.app/i)).toBeInTheDocument();
    unmount();

    mockCompletePasswordRecovery.mockResolvedValueOnce({ status: "complete" });
    recoveryState = {
      status: "ready",
      completePasswordRecovery: mockCompletePasswordRecovery,
      pending: false,
    };

    render(
      <MemoryRouter initialEntries={["/reset-password?code=rec-1"]}>
        <ResetPasswordPage />
      </MemoryRouter>,
    );

    fireEvent.change(screen.getByLabelText(/^nova senha$/i), {
      target: { value: "nova-senha-123" },
    });
    fireEvent.change(screen.getByLabelText(/confirmar nova senha/i), {
      target: { value: "nova-senha-123" },
    });
    fireEvent.click(screen.getByRole("button", { name: /redefinir senha/i }));

    await waitFor(() => {
      expect(mockCompletePasswordRecovery).toHaveBeenCalledWith({
        newPassword: "nova-senha-123",
      });
    });
  });

  it("ConfirmEmailChangePage exibe confirmação quando alteração de e-mail completa", () => {
    confirmEmailState = { status: "complete" };

    render(
      <MemoryRouter initialEntries={["/confirm-email-change?code=chg-1"]}>
        <ConfirmEmailChangePage />
      </MemoryRouter>,
    );

    expect(screen.getByText(/e-mail alterado com sucesso/i)).toBeInTheDocument();
  });
});
