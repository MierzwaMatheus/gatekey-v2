import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { getFunctionName, type FunctionReference } from "convex/server";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ErrorPage } from "./ErrorPage";
import { PendingAccessPage } from "./PendingAccessPage";

let queryResolver: (name: string) => unknown = () => undefined;

vi.mock("convex/react", () => ({
  useConvexAuth: () => ({ isAuthenticated: false, isLoading: false }),
  useQuery: (ref: FunctionReference<"query">, args: unknown) => {
    if (args === "skip") return undefined;
    return queryResolver(getFunctionName(ref));
  },
}));

vi.mock("@convex-dev/auth/react", () => ({
  useAuthActions: () => ({ signOut: vi.fn() }),
}));

afterEach(() => {
  cleanup();
  queryResolver = () => undefined;
});

describe("PendingAccessPage", () => {
  it("exibe aviso de acesso pendente com branding do tenant e selo protegido por GateKey", () => {
    queryResolver = (name) => {
      if (name === "oidc/authorize:getPublicTenantBranding") {
        return {
          slug: "tucano",
          name: "Tucano",
          branding: { name: "Tucano", color: "#22D3EE", isCustomBrand: true },
        };
      }
      return undefined;
    };

    render(
      <MemoryRouter initialEntries={["/t/tucano/acesso-pendente"]}>
        <Routes>
          <Route path="/t/:slug/acesso-pendente" element={<PendingAccessPage />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByText(/acesso pendente/i)).toBeInTheDocument();
    expect(screen.getByText(/protegido por GateKey/i)).toBeInTheDocument();
  });
});

describe("ErrorPage", () => {
  it("exibe mensagens amigáveis para client inválido, redirect inválido e acesso negado", () => {
    render(
      <MemoryRouter initialEntries={["/erro?code=client_invalido"]}>
        <ErrorPage />
      </MemoryRouter>,
    );
    expect(screen.getByText(/aplicativo inválido/i)).toBeInTheDocument();
    cleanup();

    render(
      <MemoryRouter initialEntries={["/erro?code=redirect_invalido"]}>
        <ErrorPage />
      </MemoryRouter>,
    );
    expect(screen.getByText(/redirecionamento inválid/i)).toBeInTheDocument();
    cleanup();

    render(
      <MemoryRouter initialEntries={["/erro?code=access_denied"]}>
        <ErrorPage />
      </MemoryRouter>,
    );
    expect(screen.getByText(/acesso negado/i)).toBeInTheDocument();
  });
});
