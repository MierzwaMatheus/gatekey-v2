import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { getFunctionName, type FunctionReference } from "convex/server";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { markPasswordLogin } from "../../lib/fingerprintInvite";
import { readTemporaryChoice, saveTemporaryChoice } from "../../lib/temporarySession";
import { LoginPage } from "./LoginPage";

const fns: Record<string, ReturnType<typeof vi.fn>> = {};
const fn = (name: string) => (fns[name] ??= vi.fn(async () => undefined));
let data: Record<string, unknown> = {};
let authenticated = false;
const signIn = vi.fn();
const signOut = vi.fn(async () => undefined);
const setSession = vi.fn(async () => undefined);
const auth = { signOut, setSession };

vi.mock("convex/react", () => ({
  useConvexAuth: () => ({ isAuthenticated: authenticated, isLoading: false }),
  useQuery: (ref: FunctionReference<"query">, args: unknown) =>
    args === "skip" ? undefined : data[getFunctionName(ref)],
  useMutation: (ref: FunctionReference<"mutation">) => fn(getFunctionName(ref)),
  useAction: (ref: FunctionReference<"action">) => fn(getFunctionName(ref)),
}));
vi.mock("@convex-dev/auth/react", () => ({ useAuthActions: () => auth }));
vi.mock("@convex-dev/auth/methods/email-password/react", () => ({
  useSignInWithEmailPassword: () => ({ signIn, pending: false }),
}));
vi.mock("@convex-dev/auth/methods/google/react", () => ({
  useSignInWithGoogle: () => ({ signIn: vi.fn() }),
}));
vi.mock("@convex-dev/auth/methods/oauth/react", () => ({
  useOauth: () => ({ flowError: null }),
}));

const session = {
  userId: "u1",
  sessionId: "nova",
  mfaStatus: "not_required",
  mfaPending: false,
  authMethod: "emailPassword",
};
const tree = (
  <MemoryRouter initialEntries={["/login"]}>
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/admin" element={<p>Painel</p>} />
      <Route path="/mfa/verificar" element={<p>MFA</p>} />
    </Routes>
  </MemoryRouter>
);

beforeEach(() => {
  authenticated = false;
  data = {};
});
afterEach(() => {
  cleanup();
  sessionStorage.clear();
  localStorage.clear();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  for (const key of Object.keys(fns)) delete fns[key];
});

describe("Este computador não é meu", () => {
  it("guarda 1 h por padrão antes de entrar", async () => {
    signIn.mockResolvedValue({ status: "complete" });
    render(tree);
    fireEvent.click(screen.getByLabelText("Este computador não é meu"));
    fireEvent.change(screen.getByLabelText("E-mail"), { target: { value: "ana@mmlo.app" } });
    fireEvent.change(screen.getByLabelText("Senha"), { target: { value: "senha" } });
    fireEvent.click(screen.getByRole("button", { name: "Entrar" }));
    await waitFor(() => expect(signIn).toHaveBeenCalled());
    expect(readTemporaryChoice()).toEqual({ minutes: 60, replaces: null });
  });

  it("põe o prazo antes do MFA e só então segue", async () => {
    saveTemporaryChoice({ minutes: 240, replaces: null });
    authenticated = true;
    data["auth:getCurrentSession"] = { ...session, mfaStatus: "pending", mfaPending: true };
    const view = render(tree);
    await waitFor(() =>
      expect(fn("account/temporary:start")).toHaveBeenCalledWith({ minutes: 240 }),
    );
    expect(screen.queryByText("MFA")).not.toBeInTheDocument();
    data["auth:getCurrentSession"] = {
      ...session,
      mfaStatus: "pending",
      mfaPending: true,
      temporaryUntil: Date.now() + 1000,
    };
    view.rerender(<div />);
    view.rerender(tree);
    expect(await screen.findByText("MFA")).toBeInTheDocument();
    expect(readTemporaryChoice()).toBeNull();
  });

  it("se o prazo falhar, sai da conta em vez de abrir sessão normal", async () => {
    saveTemporaryChoice({ minutes: 60, replaces: null });
    authenticated = true;
    data["auth:getCurrentSession"] = session;
    fn("account/temporary:start").mockRejectedValue(new Error("rede"));
    signOut.mockImplementationOnce(async () => {
      authenticated = false;
      delete data["auth:getCurrentSession"];
    });
    render(tree);
    expect(await screen.findByRole("alert")).toHaveTextContent("Entre de novo");
    expect(signOut).toHaveBeenCalled();
    expect(readTemporaryChoice()).toBeNull();
    expect(screen.queryByText("Painel")).not.toBeInTheDocument();
  });

  it("se nem sair da conta der certo, para e deixa tentar de novo", async () => {
    saveTemporaryChoice({ minutes: 60, replaces: null });
    authenticated = true;
    data["auth:getCurrentSession"] = session;
    fn("account/temporary:start").mockRejectedValueOnce(new Error("rede"));
    signOut.mockRejectedValueOnce(new Error("rede"));
    render(tree);
    const retry = await screen.findByRole("button", { name: "Tentar de novo" });
    expect(screen.queryByText("Painel")).not.toBeInTheDocument();
    fireEvent.click(retry);
    await waitFor(() => expect(fn("account/temporary:start")).toHaveBeenCalledTimes(2));
  });

  it("não mexe na sessão que já estava aberta antes do login", () => {
    saveTemporaryChoice({ minutes: 60, replaces: "nova" });
    authenticated = true;
    data["auth:getCurrentSession"] = session;
    render(tree);
    expect(fn("account/temporary:start")).not.toHaveBeenCalled();
  });
});

describe("Entrar com o celular", () => {
  it("troca o código aprovado pela sessão", async () => {
    fn("phoneLogin:claim").mockResolvedValue({
      browserSecret: "segredo",
      expiresAt: Date.now() + 60_000,
    });
    fn("auth:finishPhoneSignIn").mockResolvedValue({ status: "complete", tokens: { t: 1 } });
    data["phoneLogin:browserStatus"] = "approved";
    render(tree);
    fireEvent.click(screen.getByRole("button", { name: "Entrar com o celular" }));
    fireEvent.change(screen.getByLabelText("Código do celular"), { target: { value: "12345678" } });
    fireEvent.click(screen.getByRole("button", { name: "Continuar" }));
    await waitFor(() => expect(setSession).toHaveBeenCalledWith({ t: 1 }));
    expect(fn("phoneLogin:claim")).toHaveBeenCalledWith({ code: "1234 5678" });
    expect(fn("auth:finishPhoneSignIn")).toHaveBeenCalledTimes(1);
  });

  it("avisa quando o celular recusa", async () => {
    fn("phoneLogin:claim").mockResolvedValue({
      browserSecret: "segredo",
      expiresAt: Date.now() + 60_000,
    });
    data["phoneLogin:browserStatus"] = "denied";
    render(tree);
    fireEvent.click(screen.getByRole("button", { name: "Entrar com o celular" }));
    fireEvent.change(screen.getByLabelText("Código do celular"), { target: { value: "12345678" } });
    fireEvent.click(screen.getByRole("button", { name: "Continuar" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("recusado no celular");
  });
});

describe("convite da digital", () => {
  function onPhone(available: boolean) {
    vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 (Linux; Android 15) Chrome/140" });
    vi.stubGlobal("PublicKeyCredential", {
      isUserVerifyingPlatformAuthenticatorAvailable: async () => available,
    });
    markPasswordLogin();
    authenticated = true;
    data["auth:getCurrentSession"] = session;
  }

  it("aparece no celular depois da senha e 'Agora não' segue sem perguntar de novo", async () => {
    onPhone(true);
    render(tree);
    fireEvent.click(await screen.findByRole("button", { name: "Agora não" }));
    expect(await screen.findByText("Painel")).toBeInTheDocument();
    cleanup();
    markPasswordLogin();
    render(tree);
    expect(await screen.findByText("Painel")).toBeInTheDocument();
  });

  it("não aparece sem leitor no aparelho", async () => {
    onPhone(false);
    render(tree);
    expect(await screen.findByText("Painel")).toBeInTheDocument();
  });
});

describe("digital presa ao aparelho", () => {
  it("entra sem digitar o e-mail: usa o que ficou guardado no celular", async () => {
    localStorage.setItem("gk:device-passkey-email", "ana@mmlo.app");
    fn("auth:startPasskeySignIn").mockResolvedValue({
      success: false,
      userError: { error: "EMAIL_NOT_FOUND" },
    });
    render(tree);
    fireEvent.click(screen.getByRole("button", { name: "Entrar com passkey" }));
    await waitFor(() =>
      expect(fn("auth:startPasskeySignIn")).toHaveBeenCalledWith({ email: "ana@mmlo.app" }),
    );
    // Conta que não existe mais: esquece.
    await waitFor(() => expect(localStorage.getItem("gk:device-passkey-email")).toBeNull());
  });
});
