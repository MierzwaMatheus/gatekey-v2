import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { getFunctionName, type FunctionReference } from "convex/server";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { InviteAcceptPage, PENDING_INVITE_KEY } from "./InviteAcceptPage";

let authed = false;
const accept = vi.fn();
const googleSignIn = vi.fn();
const invite = {
  email: "ana@mmlo.app",
  tenantName: "mmlo",
  tenantSlug: "mmlo",
  status: "pending",
  presentation: null as { sender: string; purpose: string } | null,
  googleApps: [] as string[],
};

vi.mock("@convex-dev/auth/methods/google/react", () => ({
  useSignInWithGoogle: () => ({ signIn: googleSignIn }),
}));
vi.mock("@convex-dev/auth/methods/oauth/react", () => ({
  useOauth: () => ({ flowError: null }),
}));

vi.mock("convex/react", () => ({
  useConvexAuth: () => ({ isAuthenticated: authed, isLoading: false }),
  useQuery: (ref: FunctionReference<"query">, args: unknown) => {
    if (args === "skip") return undefined;
    return getFunctionName(ref) === "tenantInvites:getByToken" ? invite : undefined;
  },
  useMutation: () => accept,
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  invite.presentation = null;
  invite.googleApps = [];
  localStorage.clear();
});

const renderPage = () =>
  render(
    <MemoryRouter initialEntries={["/convite?token=abc"]}>
      <InviteAcceptPage />
    </MemoryRouter>,
  );

describe("InviteAcceptPage", () => {
  it("sem login: mostra o convite e guarda o token para depois do cadastro", () => {
    authed = false;
    renderPage();
    expect(screen.getByText(/ana@mmlo\.app/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /criar conta/i })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /já tenho conta/i })).toHaveAttribute(
      "href",
      `/login?from=${encodeURIComponent("/convite?token=abc")}`,
    );
    expect(localStorage.getItem(PENDING_INVITE_KEY)).toBe("abc");
  });

  it("título: nome do tenant no padrão, nome do app quando o perfil tem texto próprio", () => {
    authed = false;
    renderPage();
    expect(screen.getByText("Convite para mmlo")).toBeInTheDocument();
    cleanup();
    invite.presentation = { sender: "Oficina Exemplo", purpose: "acompanhar seu carro" };
    renderPage();
    expect(screen.getByText("Oficina Exemplo te convidou")).toBeInTheDocument();
    expect(screen.getByText(/Para acompanhar seu carro/)).toBeInTheDocument();
    expect(screen.queryByText(/mmlo$/)).not.toBeInTheDocument();
  });

  it("logado: aceita e lista os apps liberados", async () => {
    authed = true;
    accept.mockResolvedValue({
      apps: [{ clientId: "c1", name: "MY·SHORT", url: "https://short.mmlo.app" }],
    });
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: /aceitar convite/i }));
    await waitFor(() => expect(accept).toHaveBeenCalledWith({ token: "abc" }));
    expect(await screen.findByRole("link", { name: /MY·SHORT/ })).toHaveAttribute(
      "href",
      "https://short.mmlo.app",
    );
  });

  it("sem app com Google: não mostra o botão do Google", () => {
    authed = false;
    renderPage();
    expect(screen.queryByRole("button", { name: /entrar com google/i })).not.toBeInTheDocument();
  });

  it("app com Google: botão do Google e aviso de usar a conta Google do convite", async () => {
    authed = false;
    invite.googleApps = ["MY·SHORT"];
    googleSignIn.mockResolvedValue({ status: "redirect" });
    renderPage();
    expect(
      screen.getByText(/com o Google, você entra só em MY·SHORT/i),
    ).toBeInTheDocument();
    expect(screen.getByText(/conta Google de ana@mmlo\.app/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /entrar com google/i }));
    await waitFor(() =>
      expect(googleSignIn).toHaveBeenCalledWith({ redirectTo: window.location.href }),
    );
  });

  it("logado: não mostra o botão do Google", () => {
    authed = true;
    invite.googleApps = ["MY·SHORT"];
    renderPage();
    expect(screen.queryByRole("button", { name: /entrar com google/i })).not.toBeInTheDocument();
  });
});
