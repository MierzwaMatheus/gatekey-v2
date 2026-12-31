// O servidor encerra o pedido na mesma transação que responde: a consulta reativa pode mostrar o
// pedido encerrado antes de a resposta chegar. Nenhuma tela pode tratar isso como erro.
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { getFunctionName, type FunctionReference } from "convex/server";
import { useSyncExternalStore } from "react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConnectPage } from "../connect/ConnectPage";
import { MfaEnrollPage } from "../mfa/MfaEnrollPage";
import { MfaVerifyPage } from "../mfa/MfaVerifyPage";
import { savePendingAuthRequest } from "../../lib/oidcFlow";
import { ConsentPage } from "./ConsentPage";
import { ErrorPage } from "./ErrorPage";
import { InviteAcceptPage } from "./InviteAcceptPage";
import { LoginPage } from "./LoginPage";
import { PendingAccessPage } from "./PendingAccessPage";
import { PhoneSignIn } from "./PhoneSignIn";

let data: Record<string, unknown> = {};
let authenticated = true;
let version = 0;
const listeners = new Set<() => void>();
/** Simula o servidor empurrando um resultado novo para as consultas. */
function push(next: Record<string, unknown>) {
  act(() => {
    data = { ...data, ...next };
    version += 1;
    for (const listener of listeners) listener();
  });
}
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

const fns: Record<string, ReturnType<typeof vi.fn>> = {};
const fn = (name: string) => (fns[name] ??= vi.fn(async () => undefined));
const submitForm = vi.fn();
const auth = { signOut: vi.fn(), setSession: vi.fn() };

vi.mock("convex/react", () => ({
  useConvexAuth: () => ({ isAuthenticated: authenticated, isLoading: false }),
  useQuery: (ref: FunctionReference<"query">, args: unknown) => {
    useSyncExternalStore(subscribe, () => version);
    return args === "skip" ? undefined : data[getFunctionName(ref)];
  },
  useMutation: (ref: FunctionReference<"mutation">) => fn(getFunctionName(ref)),
  useAction: (ref: FunctionReference<"action">) => fn(getFunctionName(ref)),
}));
vi.mock("@convex-dev/auth/react", () => ({ useAuthActions: () => auth }));
vi.mock("@convex-dev/auth/methods/email-password/react", () => ({
  useSignInWithEmailPassword: () => ({ signIn: vi.fn(), pending: false }),
}));
vi.mock("@convex-dev/auth/methods/google/react", () => ({
  useSignInWithGoogle: () => ({ signIn: vi.fn() }),
}));
vi.mock("@convex-dev/auth/methods/oauth/react", () => ({ useOauth: () => ({ flowError: null }) }));
vi.mock("qrcode", () => ({ default: { toDataURL: async () => "data:image/png;base64,QR" } }));
vi.mock("../../lib/oidcFlow", async () => ({
  ...(await vi.importActual<typeof import("../../lib/oidcFlow")>("../../lib/oidcFlow")),
  submitSsoSessionForm: (...args: unknown[]) => submitForm(...args),
}));

const SESSION = "auth:getCurrentSession";
const REQUEST = "oidc/authorize:getAuthRequest";
const BRANDING = "oidc/authorize:getPublicTenantBranding";
const DENIED = "oidc/authorize:getDeniedAuthRequest";
const COMPLETE = "oidc/authorize:completeAuthorization";

const session = {
  sessionId: "s1",
  userId: "u1",
  email: "ana@mmlo.app",
  authMethod: "emailPasskey",
  mfaStatus: "not_required",
  mfaPending: false,
};
const request = {
  requestId: "req-1",
  tenantSlug: "tucano",
  tenantName: "Tucano",
  clientId: "gk_1",
  clientName: "Tucano Web",
  branding: { name: "Marca Tucano", color: "#22D3EE", isCustomBrand: true },
  loginPage: { theme: "light", showGateKeyBadge: false, showMmloFooter: false },
  scopes: ["openid"],
  consentGranted: false,
};

const visited: string[] = [];
function Spy({ name }: { name: string }) {
  const { search } = useLocation();
  visited.push(`${name}${search}`);
  return <p>{name}</p>;
}

function open(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/consent" element={<ConsentPage />} />
        <Route path="/convite" element={<InviteAcceptPage />} />
        <Route path="/connect" element={<ConnectPage onRedirect={submitForm} />} />
        <Route path="/mfa/cadastrar" element={<MfaEnrollPage />} />
        <Route path="/mfa/verificar" element={<MfaVerifyPage />} />
        <Route path="/celular-login" element={<PhoneSignIn onCancel={() => {}} />} />
        <Route path="/erro-real" element={<ErrorPage />} />
        <Route path="/t/:slug/acesso-pendente" element={<PendingAccessPage />} />
        <Route path="/erro" element={<Spy name="erro" />} />
        <Route path="/admin" element={<Spy name="admin" />} />
      </Routes>
    </MemoryRouter>,
  );
}

function deferred(name: string) {
  let resolve: (value: unknown) => void = () => {};
  let reject: (error: unknown) => void = () => {};
  fn(name).mockImplementationOnce(
    () =>
      new Promise((res, rej) => {
        resolve = res;
        reject = rej;
      }),
  );
  return {
    resolve: (value: unknown) => act(async () => resolve(value)),
    reject: (error: unknown) => act(async () => reject(error)),
  };
}

const root = () => document.querySelector("[data-gk-auth='root']");

beforeEach(() => {
  authenticated = true;
  data = { [SESSION]: session };
  visited.length = 0;
});
afterEach(() => {
  cleanup();
  sessionStorage.clear();
  localStorage.clear();
  vi.clearAllMocks();
  for (const key of Object.keys(fns)) delete fns[key];
});

describe("marca do app durante o login", () => {
  it("login: enquanto a marca não chega, não mostra a tela do GateKey", () => {
    authenticated = false;
    data = {};
    open("/login?auth_request=req-1&tenant=tucano");
    expect(root()).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent("Carregando");
    push({ [REQUEST]: request });
    expect(root()).toHaveAttribute("data-gk-auth-theme", "light");
    expect(screen.getByText("Marca Tucano")).toBeInTheDocument();
  });

  it("login só com o tenant também espera a marca; sem marca conhecida abre o do GateKey", () => {
    authenticated = false;
    data = {};
    open("/login?tenant=tucano");
    expect(root()).toBeNull();
    push({ [BRANDING]: null });
    expect(root()).not.toBeNull();
    cleanup();
    open("/login");
    expect(root()).not.toBeNull();
  });

  it("consentimento, erro e acesso pendente esperam a marca", () => {
    for (const path of [
      "/consent?auth_request=req-1&tenant=tucano",
      "/erro-real?auth_request=req-1&tenant=tucano",
      "/t/tucano/acesso-pendente",
    ]) {
      open(path);
      expect(root()).toBeNull();
      cleanup();
    }
  });

  it("erro: não mostra 'pedido expirado' antes de saber o motivo real", () => {
    open("/erro-real?auth_request=req-1&tenant=tucano");
    push({ [BRANDING]: null });
    expect(screen.queryByText(/inválida ou expirada/)).not.toBeInTheDocument();
    push({ [DENIED]: { appName: "Tucano", reason: "SUSPENDED", returnUrl: "https://a.b/" } });
    expect(screen.getByText("Acesso suspenso")).toBeInTheDocument();
  });

  it("login: mantém a marca do app até sair da página", async () => {
    data[REQUEST] = request;
    const reply = deferred(COMPLETE);
    open("/login?auth_request=req-1&tenant=tucano");
    await waitFor(() => expect(fn(COMPLETE)).toHaveBeenCalled());
    push({ [REQUEST]: null });
    expect(screen.getByText("Marca Tucano")).toBeInTheDocument();
    expect(screen.getByText("Tucano Web")).toBeInTheDocument();
    await reply.resolve({ status: "complete", handoffCode: "h" });
    expect(screen.getByText("Marca Tucano")).toBeInTheDocument();
    expect(submitForm).toHaveBeenCalledWith("tucano", "h");
  });
});

describe("pedido encerrado antes de a resposta chegar", () => {
  it("login com o pedido guardado na aba: volta ao app, não ao painel", async () => {
    savePendingAuthRequest("req-1", "tucano");
    data[REQUEST] = request;
    const reply = deferred(COMPLETE);
    open("/login");
    await waitFor(() => expect(fn(COMPLETE)).toHaveBeenCalled());
    push({ [REQUEST]: null });
    await reply.resolve({ status: "complete", handoffCode: "h" });
    push({ [SESSION]: { ...session } });
    expect(submitForm).toHaveBeenCalledWith("tucano", "h");
    expect(visited).toEqual([]);
  });

  it("login: a nova tentativa apaga o erro da anterior", async () => {
    data[REQUEST] = request;
    const first = deferred(COMPLETE);
    open("/login?auth_request=req-1&tenant=tucano");
    await waitFor(() => expect(fn(COMPLETE)).toHaveBeenCalledTimes(1));
    await first.reject(new Error("falhou"));
    expect(screen.getByRole("alert")).toBeInTheDocument();
    deferred(COMPLETE);
    push({ [SESSION]: { ...session, sessionId: "s2" } });
    await waitFor(() => expect(fn(COMPLETE)).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("consentimento: permitir não passa pela tela de erro", async () => {
    data[REQUEST] = request;
    const reply = deferred(COMPLETE);
    open("/consent?auth_request=req-1&tenant=tucano");
    fireEvent.click(screen.getByRole("button", { name: "Permitir" }));
    push({ [REQUEST]: null });
    expect(visited).toEqual([]);
    expect(screen.getByText("Marca Tucano")).toBeInTheDocument();
    await reply.resolve({ status: "complete", handoffCode: "h" });
    expect(submitForm).toHaveBeenCalledWith("tucano", "h");
    expect(visited).toEqual([]);
  });

  it("celular: pedido consumido ao concluir não vira 'O pedido venceu'", async () => {
    fn("phoneLogin:claim").mockResolvedValue({
      browserSecret: "b",
      expiresAt: Date.now() + 60_000,
    });
    const reply = deferred("auth:finishPhoneSignIn");
    open("/celular-login");
    fireEvent.change(screen.getByLabelText("Código do celular"), { target: { value: "12345678" } });
    fireEvent.click(screen.getByRole("button", { name: "Continuar" }));
    await screen.findByText(/Código aceito/);
    push({ "phoneLogin:browserStatus": "approved" });
    push({ "phoneLogin:browserStatus": null });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    await reply.resolve({ status: "complete", tokens: {} });
    expect(auth.setSession).toHaveBeenCalled();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("convite: aceitar não mostra 'já foi aceito'", async () => {
    const invite = { status: "pending", tenantName: "Tucano", email: "a@b.c", googleApps: [] };
    data["tenantInvites:getByToken"] = invite;
    const reply = deferred("tenantInvites:accept");
    open("/convite?token=t");
    fireEvent.click(screen.getByRole("button", { name: "Aceitar convite" }));
    push({ "tenantInvites:getByToken": { ...invite, status: "accepted" } });
    expect(screen.queryByText("Convite indisponível")).not.toBeInTheDocument();
    await reply.resolve({ apps: [] });
    expect(screen.getByText("Convite aceito")).toBeInTheDocument();
  });

  it("agente: permitir não mostra 'inválido ou expirado'", async () => {
    const pedido = { status: "pending", clientName: "Agente", redirectUri: "http://x", scopes: [] };
    data["mcp:getAuthRequest"] = pedido;
    const reply = deferred("mcp:authorize");
    open("/connect?request=r");
    fireEvent.click(screen.getByRole("button", { name: /permitir/i }));
    push({ "mcp:getAuthRequest": { ...pedido, status: "approved" } });
    expect(screen.queryByText(/inválido ou expirado/)).not.toBeInTheDocument();
    await reply.resolve({ redirectUrl: "http://x/ok" });
    expect(submitForm).toHaveBeenCalledWith("http://x/ok");
  });

  it("MFA: ativar não pula os códigos de recuperação", async () => {
    data["mfa:status"] = { policy: "required", totpEnabled: false };
    fn("mfa:startTotpEnrollment").mockResolvedValue({ secret: "ABC", otpauthUri: "otpauth://x" });
    const reply = deferred("mfa:confirmTotpEnrollment");
    open("/mfa/cadastrar");
    await screen.findByText("ABC");
    fireEvent.change(screen.getByLabelText(/código de confirmação/i), {
      target: { value: "123456" },
    });
    fireEvent.click(screen.getByRole("button", { name: /confirmar e ativar/i }));
    push({ "mfa:status": { policy: "required", totpEnabled: true } });
    await reply.resolve({ backupCodes: ["aaaaa-bbbbb"] });
    expect(screen.getByText("aaaaa-bbbbb")).toBeInTheDocument();
  });
});

describe("MFA verificado", () => {
  it("resposta atrasada não puxa a pessoa de volta depois de seguir em frente", async () => {
    data[SESSION] = { ...session, mfaStatus: "pending", mfaPending: true };
    data[REQUEST] = request;
    const verify = deferred("mfa:verifyChallenge");
    fn(COMPLETE).mockResolvedValue({ status: "denied" });
    render(
      <MemoryRouter
        initialEntries={[
          { pathname: "/mfa/verificar", state: { from: "/login?auth_request=req-1" } },
        ]}
      >
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/mfa/verificar" element={<MfaVerifyPage />} />
          <Route path="/erro" element={<Spy name="erro" />} />
        </Routes>
      </MemoryRouter>,
    );
    fireEvent.change(screen.getByLabelText("Código de 6 dígitos"), { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: "Verificar" }));
    push({ [SESSION]: session });
    await screen.findByText("erro");
    await verify.resolve(undefined);
    expect(screen.getByText("erro")).toBeInTheDocument();
    expect(fn(COMPLETE)).toHaveBeenCalledTimes(1);
  });
});
