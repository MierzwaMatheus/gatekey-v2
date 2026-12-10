import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { getFunctionName, type FunctionReference } from "convex/server";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { InviteAcceptPage, PENDING_INVITE_KEY } from "./InviteAcceptPage";

let authed = false;
const accept = vi.fn();
const invite = { email: "ana@mmlo.app", tenantName: "mmlo", tenantSlug: "mmlo", status: "pending" };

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
});
