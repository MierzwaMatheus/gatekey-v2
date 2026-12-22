import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { getFunctionName, type FunctionReference } from "convex/server";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { devicePasskeyEmail } from "../../lib/devicePasskey";
import { PhonePage } from "./PhonePage";

const register = vi.fn<(options: unknown) => Promise<unknown>>(async () => ({ id: "nova" }));
const fns: Record<string, ReturnType<typeof vi.fn>> = {};
const fn = (name: string) => (fns[name] ??= vi.fn());
let data: Record<string, unknown> = {};

vi.mock("convex/react", () => ({
  useConvexAuth: () => ({ isAuthenticated: true, isLoading: false }),
  useQuery: (ref: FunctionReference<"query">, args: unknown) =>
    args === "skip" ? undefined : data[getFunctionName(ref)],
  useMutation: (ref: FunctionReference<"mutation">) => fn(getFunctionName(ref)),
  useAction: (ref: FunctionReference<"action">) => fn(getFunctionName(ref)),
}));
vi.mock("@convex-dev/auth/react", () => ({ useAuthActions: () => ({ signOut: vi.fn() }) }));
vi.mock("../../lib/useUserLook", () => ({ useUserLook: () => ({}) }));
vi.mock("../../lib/webauthn", () => ({
  authenticatePasskeyWithBrowser: async () => ({ id: "assinatura" }),
  registerPasskeyWithBrowser: (options: unknown) => register(options),
}));

const session = {
  userId: "u1",
  sessionId: "celular",
  mfaStatus: "not_required",
  mfaPending: false,
  authMethod: "emailPasskey",
};
const pc = {
  sessionId: "pc",
  creationTime: Date.now(),
  lastRefreshedAt: Date.now(),
  authMethod: "phone",
  isCurrent: false,
  device: "Chrome no Windows",
  temporaryUntil: Date.now() + 3_600_000,
};

const open = () =>
  render(
    <MemoryRouter>
      <PhonePage />
    </MemoryRouter>,
  );

beforeEach(() => {
  data = {
    "auth:getCurrentSession": session,
    "auth:listPasskeys": [{ passkeyId: "p1" }],
    "account/sessions:list": [pc],
  };
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
  register.mockClear();
  for (const key of Object.keys(fns)) delete fns[key];
});

describe("PhonePage", () => {
  it("gera o código com a digital e libera com 1 h já marcada", async () => {
    fn("phoneLogin:createCode").mockResolvedValue({
      requestId: "r1",
      code: "12345678",
      expiresAt: Date.now() + 60_000,
    });
    data["phoneLogin:phoneStatus"] = { status: "waiting", expiresAt: Date.now() + 60_000 };
    const view = open();
    fireEvent.click(screen.getByRole("button", { name: "Gerar código" }));
    expect(await screen.findByText("1234 5678")).toBeInTheDocument();
    expect(fn("phoneLogin:createCode")).toHaveBeenCalledWith({ response: { id: "assinatura" } });

    data["phoneLogin:phoneStatus"] = {
      status: "claimed",
      device: "Edge no Windows",
      expiresAt: Date.now() + 60_000,
    };
    view.rerender(
      <MemoryRouter>
        <PhonePage />
      </MemoryRouter>,
    );
    expect(screen.getByText("Edge no Windows")).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "1 h" })).toHaveAttribute("aria-checked", "true");
    fireEvent.click(screen.getByRole("button", { name: "Liberar" }));
    await waitFor(() =>
      expect(fn("phoneLogin:decide")).toHaveBeenCalledWith({
        requestId: "r1",
        approve: true,
        minutes: 60,
      }),
    );
    expect(await screen.findByText("Login liberado no computador.")).toBeInTheDocument();
  });

  it("encerra e dá mais tempo a uma sessão", async () => {
    open();
    fireEvent.click(screen.getByRole("button", { name: "Encerrar" }));
    await waitFor(() =>
      expect(fn("account/sessions:revoke")).toHaveBeenCalledWith({ sessionId: "pc" }),
    );
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Dar mais tempo" })).toBeEnabled(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Dar mais tempo" }));
    fireEvent.click(screen.getByRole("radio", { name: "4 h" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirmar com a digital" }));
    await waitFor(() =>
      expect(fn("phoneLogin:extendSession")).toHaveBeenCalledWith({
        sessionId: "pc",
        minutes: 240,
        response: { id: "assinatura" },
      }),
    );
  });

  it("sem digital cadastrada, pede o cadastro", () => {
    data["auth:listPasskeys"] = [];
    open();
    expect(screen.getByRole("button", { name: "Cadastrar a digital" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Gerar código" })).not.toBeInTheDocument();
  });

  it("no Android, cadastra a digital presa ao aparelho e lembra a conta", async () => {
    vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 (Linux; Android 15) Chrome/140" });
    data["auth:listPasskeys"] = [];
    fn("auth:startPasskeyRegistration").mockResolvedValue({
      success: true,
      options: { user: { name: "ana@mmlo.app" }, authenticatorSelection: {} },
    });
    fn("auth:finishPasskeyRegistration").mockResolvedValue({ success: true });
    open();
    fireEvent.click(screen.getByRole("button", { name: "Cadastrar a digital" }));
    expect(await screen.findByText("Digital cadastrada.")).toBeInTheDocument();
    expect(register.mock.calls[0]![0]).toMatchObject({
      authenticatorSelection: { authenticatorAttachment: "platform", residentKey: "discouraged" },
    });
    expect(devicePasskeyEmail()).toBe("ana@mmlo.app");
  });

  it("numa sessão temporária não libera login nem dá mais tempo", () => {
    data["auth:getCurrentSession"] = { ...session, temporaryUntil: Date.now() + 60_000 };
    open();
    expect(screen.queryByRole("button", { name: "Gerar código" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Dar mais tempo" })).not.toBeInTheDocument();
    expect(screen.getByText(/Sessão temporária: termina/)).toBeInTheDocument();
  });
});
