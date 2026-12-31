import "@testing-library/jest-dom/vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { getFunctionName, type FunctionReference } from "convex/server";
import type { ReactElement } from "react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { savePendingAuthRequest } from "../../lib/oidcFlow";
import { MfaEnrollPage } from "../mfa/MfaEnrollPage";
import { MfaVerifyPage } from "../mfa/MfaVerifyPage";
import { ResetPasswordPage } from "./ResetPasswordPage";
import { SignUpPage } from "./SignUpPage";
import { ValidateEmailPage } from "./ValidateEmailPage";

let request: unknown;
let asked: unknown[] = [];

vi.mock("convex/react", () => ({
  useConvexAuth: () => ({ isAuthenticated: true, isLoading: false }),
  useQuery: (ref: FunctionReference<"query">, args: unknown) => {
    if (args === "skip") return undefined;
    const name = getFunctionName(ref);
    if (name === "oidc/authorize:getAuthRequest") {
      asked.push(args);
      return request;
    }
    if (name === "mfa:status") return { policy: "required", totpEnabled: false };
    return { mfaStatus: name === "auth:getCurrentSession" ? mfa : undefined, mfaPending: true };
  },
  useAction: () => vi.fn(async () => ({ secret: "ABC", otpauthUri: "otpauth://x" })),
  useMutation: () => vi.fn(),
}));
vi.mock("qrcode", () => ({ default: { toDataURL: async () => "data:image/png;base64,QR" } }));
vi.mock("@convex-dev/auth/react", () => ({ useAuthActions: () => ({ signOut: vi.fn() }) }));
vi.mock("@convex-dev/auth/methods/email-password/react", () => ({
  useSignUpWithEmailPassword: () => ({ signUp: vi.fn(), pending: false }),
  useCompleteSignUpWithEmailPassword: () => ({ status: "loading" }),
  useStartPasswordRecovery: () => ({ startPasswordRecovery: vi.fn(), pending: false }),
  useCompletePasswordRecovery: () => ({ status: "ready", pending: false }),
}));

let mfa = "pending";
const app = {
  requestId: "req-1",
  clientName: "Oficina",
  branding: { name: "Marca Ramirez", color: "#550910", isCustomBrand: true },
  loginPage: { theme: "light" },
};
const root = () => document.querySelector("[data-gk-auth='root']");

type Entry = string | { pathname: string; search?: string; state?: unknown };
const tree = (page: ReactElement, entry: Entry) => (
  <MemoryRouter initialEntries={[entry]}>{page}</MemoryRouter>
);

beforeEach(() => {
  request = undefined;
  asked = [];
  mfa = "pending";
});
afterEach(() => {
  cleanup();
  sessionStorage.clear();
  localStorage.clear();
});

const LOGIN = "/login?auth_request=req-1&tenant=t";
const pages: [string, () => ReactElement, Entry, string][] = [
  ["cadastro", () => <SignUpPage />, "/cadastro?auth_request=req-1", "pending"],
  ["esqueci a senha", () => <ResetPasswordPage />, "/reset-password?auth_request=req-1", "pending"],
  [
    "MFA",
    () => <MfaVerifyPage />,
    { pathname: "/mfa/verificar", state: { from: LOGIN } },
    "pending",
  ],
  [
    "cadastro do MFA",
    () => <MfaEnrollPage />,
    { pathname: "/mfa/cadastrar", state: { from: LOGIN } },
    "enroll_required",
  ],
];

describe("marca do app nas telas do meio do login", () => {
  it.each(pages)("%s: espera a marca, mostra e não perde", async (_name, page, entry, status) => {
    mfa = status;
    const view = render(tree(page(), entry));
    expect(root()).toBeNull();
    request = app;
    await act(async () => view.rerender(tree(page(), entry)));
    expect(screen.getByText("Marca Ramirez")).toBeInTheDocument();
    expect(root()).toHaveAttribute("data-gk-auth-theme", "light");
    // Pedido encerrado com a tela aberta: a marca fica.
    request = null;
    await act(async () => view.rerender(tree(page(), entry)));
    expect(screen.getByText("Marca Ramirez")).toBeInTheDocument();
  });

  it("link do e-mail em outra aba usa o último pedido do navegador", () => {
    savePendingAuthRequest("req-1", "t");
    sessionStorage.clear();
    request = app;
    render(tree(<ResetPasswordPage />, "/reset-password?code=abc"));
    expect(screen.getByText("Marca Ramirez")).toBeInTheDocument();
    cleanup();
    render(tree(<ValidateEmailPage />, "/validate-email?code=abc"));
    expect(screen.getByText("Marca Ramirez")).toBeInTheDocument();
  });

  it("sem app, com pedido vencido ou vindo do painel, é a tela do GateKey", () => {
    render(tree(<SignUpPage />, "/cadastro"));
    expect(screen.getByRole("img", { name: "GateKey" })).toBeInTheDocument();
    cleanup();
    request = null;
    render(tree(<SignUpPage />, "/cadastro?auth_request=velho"));
    expect(screen.getByRole("img", { name: "GateKey" })).toBeInTheDocument();
    cleanup();
    asked = [];
    savePendingAuthRequest("req-1", "t");
    render(tree(<MfaVerifyPage />, { pathname: "/mfa/verificar", state: { from: "/conta" } }));
    expect(asked).toEqual([]);
  });
});
