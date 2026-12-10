import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AdminLoginPage } from "./AdminLoginPage";

const mockSignIn = vi.fn();
const mockNavigate = vi.fn();

vi.mock("react-router", async () => {
  const actual = await vi.importActual<typeof import("react-router")>("react-router");
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  };
});

vi.mock("convex/react", () => ({
  useConvexAuth: () => ({ isAuthenticated: false, isLoading: false }),
}));

vi.mock("@convex-dev/auth/methods/email-password/react", () => ({
  useSignInWithEmailPassword: () => ({
    signIn: mockSignIn,
    pending: false,
  }),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("AdminLoginPage", () => {
  it("submete e-mail e senha e redireciona para /admin quando completo", async () => {
    mockSignIn.mockResolvedValueOnce({ status: "complete" });

    render(
      <MemoryRouter>
        <AdminLoginPage />
      </MemoryRouter>,
    );

    fireEvent.change(screen.getByLabelText(/e-mail/i), {
      target: { value: "admin@mmlo.app" },
    });
    fireEvent.change(screen.getByLabelText(/senha/i), {
      target: { value: "senha-forte-123" },
    });
    fireEvent.click(screen.getByRole("button", { name: /entrar/i }));

    await waitFor(() => {
      expect(mockSignIn).toHaveBeenCalledWith({
        email: "admin@mmlo.app",
        password: "senha-forte-123",
      });
      expect(mockNavigate).toHaveBeenCalledWith("/admin", { replace: true });
    });
  });

  it("exibe mensagem de erro quando as credenciais são inválidas", async () => {
    mockSignIn.mockResolvedValueOnce({
      status: "error",
      userError: { error: "INVALID_CREDENTIALS" },
    });

    render(
      <MemoryRouter>
        <AdminLoginPage />
      </MemoryRouter>,
    );

    fireEvent.change(screen.getByLabelText(/e-mail/i), {
      target: { value: "admin@mmlo.app" },
    });
    fireEvent.change(screen.getByLabelText(/senha/i), {
      target: { value: "errada" },
    });
    fireEvent.click(screen.getByRole("button", { name: /entrar/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/inválidos/i);
  });
});
