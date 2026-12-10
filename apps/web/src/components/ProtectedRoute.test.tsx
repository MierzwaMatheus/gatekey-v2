import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { getFunctionName, type FunctionReference } from "convex/server";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ProtectedRoute } from "./ProtectedRoute";

let authState = { isAuthenticated: true, isLoading: false };
let queryResolver: (name: string) => unknown = () => undefined;

vi.mock("convex/react", () => ({
  useConvexAuth: () => authState,
  useQuery: (ref: FunctionReference<"query">, args: unknown) => {
    if (args === "skip") return undefined;
    return queryResolver(getFunctionName(ref));
  },
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  authState = { isAuthenticated: true, isLoading: false };
  queryResolver = () => undefined;
});

function TargetDump({ label }: { label: string }) {
  const location = useLocation();
  const state = location.state as { from?: string } | null;
  return (
    <div>
      <span>{label}</span>
      {state?.from ? <span data-testid="origin">{state.from}</span> : null}
    </div>
  );
}

describe("ProtectedRoute", () => {
  it("redireciona para /admin/entrar com rota de origem quando não autenticado", () => {
    authState = { isAuthenticated: false, isLoading: false };

    render(
      <MemoryRouter initialEntries={["/conta"]}>
        <Routes>
          <Route
            path="/conta"
            element={
              <ProtectedRoute>
                <div>Conteúdo Conta</div>
              </ProtectedRoute>
            }
          />
          <Route path="/admin/entrar" element={<TargetDump label="Entrar" />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByText("Entrar")).toBeInTheDocument();
    expect(screen.getByTestId("origin")).toHaveTextContent("/conta");
  });

  it("redireciona para /mfa/cadastrar quando sessão está enroll_required", () => {
    queryResolver = (name) =>
      name === "auth:getCurrentSession"
        ? {
            sessionId: "s1",
            userId: "u1",
            email: "admin@mmlo.app",
            authMethod: "emailPassword",
            mfaStatus: "enroll_required",
            mfaPending: true,
          }
        : undefined;

    render(
      <MemoryRouter initialEntries={["/admin/clients?tab=1"]}>
        <Routes>
          <Route
            path="/admin/clients"
            element={
              <ProtectedRoute>
                <div>Clients</div>
              </ProtectedRoute>
            }
          />
          <Route path="/mfa/cadastrar" element={<TargetDump label="Cadastrar MFA" />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByText("Cadastrar MFA")).toBeInTheDocument();
    expect(screen.getByTestId("origin")).toHaveTextContent("/admin/clients?tab=1");
  });

  it("redireciona para /mfa/verificar quando sessão está pending", () => {
    queryResolver = (name) =>
      name === "auth:getCurrentSession"
        ? {
            sessionId: "s1",
            userId: "u1",
            email: "admin@mmlo.app",
            authMethod: "emailPassword",
            mfaStatus: "pending",
            mfaPending: true,
          }
        : undefined;

    render(
      <MemoryRouter initialEntries={["/conta"]}>
        <Routes>
          <Route
            path="/conta"
            element={
              <ProtectedRoute>
                <div>Conteúdo Conta</div>
              </ProtectedRoute>
            }
          />
          <Route path="/mfa/verificar" element={<TargetDump label="Verificar MFA" />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByText("Verificar MFA")).toBeInTheDocument();
    expect(screen.getByTestId("origin")).toHaveTextContent("/conta");
  });

  it("renderiza o conteúdo quando sessão está verificada", () => {
    queryResolver = (name) =>
      name === "auth:getCurrentSession"
        ? {
            sessionId: "s1",
            userId: "u1",
            email: "admin@mmlo.app",
            authMethod: "emailPassword",
            mfaStatus: "verified",
            mfaPending: false,
          }
        : undefined;

    render(
      <MemoryRouter initialEntries={["/conta"]}>
        <Routes>
          <Route
            path="/conta"
            element={
              <ProtectedRoute>
                <div>Conteúdo Conta</div>
              </ProtectedRoute>
            }
          />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByText("Conteúdo Conta")).toBeInTheDocument();
  });
});
