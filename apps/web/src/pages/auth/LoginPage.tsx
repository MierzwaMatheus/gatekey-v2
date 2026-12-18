import { useSignInWithEmailPassword } from "@convex-dev/auth/methods/email-password/react";
import { useOauth } from "@convex-dev/auth/methods/oauth/react";
import { useSignInWithGoogle } from "@convex-dev/auth/methods/google/react";
import { useAuthActions } from "@convex-dev/auth/react";
import { AuthShell, Button, Input, Label } from "@gatekey/ui";
import { useConvexAuth, useMutation, useQuery } from "convex/react";
import { Eye, EyeOff, KeyRound } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, Navigate, useLocation, useNavigate } from "react-router";
import { formatAuthError } from "../../lib/authErrors";
import { api } from "../../lib/convexApi";
import { friendlyError } from "../../lib/friendlyErrors";
import {
  clearPendingAuthRequest,
  createHandoffBrowserBinding,
  readPendingAuthRequest,
  savePendingAuthRequest,
  submitSsoSessionForm,
} from "../../lib/oidcFlow";
import { onLoginNotice, takeLoginNotice } from "../../lib/loginNotice";
import { getRedirectTarget } from "../../lib/redirect";
import { authenticatePasskeyWithBrowser } from "../../lib/webauthn";

export function LoginPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const { isAuthenticated, isLoading } = useConvexAuth();
  const { setSession } = useAuthActions();
  const { signIn, pending } = useSignInWithEmailPassword(api.auth);
  const { signIn: signInWithGoogle } = useSignInWithGoogle(api.auth);
  const { flowError: googleFlowError } = useOauth();
  const [googlePending, setGooglePending] = useState(false);

  const searchParams = new URLSearchParams(location.search);
  const urlAuthRequestId = searchParams.get("auth_request") ?? undefined;
  const urlTenantSlug = searchParams.get("tenant") ?? undefined;
  const loggedOut = searchParams.get("logged_out") === "1";
  const accountDeleted = searchParams.get("conta") === "excluida";

  const storedPending = urlAuthRequestId ? null : readPendingAuthRequest();
  const authRequestId = urlAuthRequestId ?? storedPending?.requestId;
  const tenantSlugHint = urlTenantSlug ?? storedPending?.tenant;

  const session = useQuery(api.auth.getCurrentSession, isAuthenticated ? {} : "skip");
  const authRequest = useQuery(
    api.oidc.authorize.getAuthRequest,
    authRequestId ? { requestId: authRequestId } : "skip",
  );
  const tenantBranding = useQuery(
    api.oidc.authorize.getPublicTenantBranding,
    !authRequestId && tenantSlugHint ? { slug: tenantSlugHint } : "skip",
  );

  const completeAuthorization = useMutation(api.oidc.authorize.completeAuthorization);
  const startPasskeySignIn = useMutation(api.auth.startPasskeySignIn);
  const finishPasskeySignIn = useMutation(api.auth.finishPasskeySignIn);

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [passkeyPending, setPasskeyPending] = useState(false);
  const [oidcError, setOidcError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Aviso de outra tela (ex.: o MFA derrubou a sessão depois de muitos códigos errados).
  useEffect(() => {
    const show = () => {
      const notice = takeLoginNotice();
      if (notice) setError(notice);
    };
    show();
    return onLoginNotice(show);
  }, []);
  const completingOidcRef = useRef(false);
  const [completingOidc, setCompletingOidc] = useState(false);

  const target = getRedirectTarget(location, "/admin");
  const fullPath = `${location.pathname}${location.search}`;
  const preserveSearch = authRequestId
    ? `?auth_request=${encodeURIComponent(authRequestId)}${
        tenantSlugHint ? `&tenant=${encodeURIComponent(tenantSlugHint)}` : ""
      }`
    : tenantSlugHint
      ? `?tenant=${encodeURIComponent(tenantSlugHint)}`
      : "";

  const effectiveTenant = authRequest?.branding ?? tenantBranding?.branding;
  const loginPage = authRequest?.loginPage;
  const showPasskey = loginPage?.showPasskey ?? true;
  const showResetPassword = loginPage?.showResetPassword ?? true;
  const showSignupLink = loginPage?.showSignupLink ?? authRequest?.signupMode !== "invite";
  // Só no login de um app que aceita Google (#28); o painel nunca mostra.
  const showGoogle = authRequest?.googleEnabled === true;
  const googleSessionRejected =
    session?.authMethod === "google" && authRequest?.googleEnabled === false;
  const googleErrorText = googleFlowError
    ? googleFlowError.error === "ACCESS_DENIED"
      ? "Login com Google cancelado."
      : googleFlowError.error === "OTHER_ERROR"
        ? friendlyError(googleFlowError.cause, {
            fallback: "Não foi possível entrar com o Google.",
          }).message
        : "O login com Google venceu. Tente de novo."
    : null;
  const pageTitle = loginPage?.title?.trim() || "Entrar";
  const pageSubtitle =
    loginPage?.subtitle?.trim() ||
    (authRequest
      ? `Acesse sua conta para continuar em ${authRequest.clientName}.`
      : "Acesse sua conta GateKey.");

  useEffect(() => {
    if (urlAuthRequestId) {
      savePendingAuthRequest(urlAuthRequestId, urlTenantSlug);
    }
  }, [urlAuthRequestId, urlTenantSlug]);

  // App que exige MFA (#30) e sessão sem código: cadastra o MFA antes de concluir o pedido.
  useEffect(() => {
    if (!authRequestId || !authRequest?.appMfaRequired || session?.mfaPending) return;
    navigate("/mfa/cadastrar", {
      state: { from: fullPath, authRequestId, appName: authRequest.clientName },
      replace: true,
    });
  }, [authRequestId, authRequest, session, fullPath, navigate]);

  useEffect(() => {
    if (isLoading || !isAuthenticated || session === undefined || session === null) {
      return;
    }

    if (session.mfaStatus === "enroll_required") {
      navigate("/mfa/cadastrar", { state: { from: fullPath }, replace: true });
      return;
    }
    if (session.mfaStatus === "pending") {
      navigate("/mfa/verificar", { state: { from: fullPath }, replace: true });
      return;
    }

    if (!authRequestId) {
      navigate(target, { replace: true });
      return;
    }

    if (
      authRequest === undefined ||
      authRequest === null ||
      authRequest.requiresReauth ||
      // App que exige MFA (#30): o efeito acima leva ao cadastro antes de concluir o pedido.
      authRequest.appMfaRequired ||
      completingOidcRef.current
    ) {
      return;
    }

    completingOidcRef.current = true;
    setCompletingOidc(true);
    const browserBinding = createHandoffBrowserBinding();
    void completeAuthorization({
      requestId: authRequestId,
      approveConsent: false,
      browserBinding,
    })
      .then((res) => {
        if (res.status === "consent_required") {
          navigate(
            `/consent?auth_request=${encodeURIComponent(authRequestId)}&tenant=${encodeURIComponent(
              authRequest.tenantSlug,
            )}`,
            { replace: true },
          );
          return;
        }
        if (res.status === "pending") {
          clearPendingAuthRequest();
          navigate(`/t/${encodeURIComponent(authRequest.tenantSlug)}/acesso-pendente`, {
            replace: true,
          });
          return;
        }
        if (res.status === "denied") {
          clearPendingAuthRequest();
          navigate(
            `/erro?auth_request=${encodeURIComponent(authRequestId)}&tenant=${encodeURIComponent(
              authRequest.tenantSlug,
            )}`,
            { replace: true },
          );
          return;
        }
        if (res.status === "complete") {
          clearPendingAuthRequest();
          submitSsoSessionForm(authRequest.tenantSlug, res.handoffCode);
        }
      })
      .catch((err) => {
        completingOidcRef.current = false;
        setCompletingOidc(false);
        setOidcError(
          friendlyError(err, {
            appName: authRequest.clientName,
            fallback: "Não foi possível concluir a autorização deste aplicativo.",
          }).message,
        );
      });
  }, [
    isLoading,
    isAuthenticated,
    session,
    authRequestId,
    authRequest,
    completeAuthorization,
    navigate,
    target,
    fullPath,
  ]);

  // Enquanto a autorização está em curso, o próprio servidor encerra o pedido (concluído ou
  // recusado) e a consulta reativa vira null antes da resposta chegar: quem decide o destino é a
  // resposta, que traz o motivo. Sem isso, a conta sem acesso via "pedido expirado".
  if (authRequestId && authRequest === null && !completingOidc) {
    return (
      <Navigate
        to={`/erro?code=invalid_request${
          tenantSlugHint ? `&tenant=${encodeURIComponent(tenantSlugHint)}` : ""
        }`}
        replace
      />
    );
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    const result = await signIn({ email: email.trim(), password });
    if (result.status !== "complete") {
      setError(formatAuthError(result.userError));
    }
  }

  async function handleGoogleSignIn() {
    setError(null);
    setGooglePending(true);
    // Volta para esta mesma URL (mantém o pedido do app); o provider conclui sozinho na volta.
    const result = await signInWithGoogle({ redirectTo: window.location.href });
    if (result.status !== "redirect") {
      setGooglePending(false);
      setError("Não foi possível abrir o login do Google.");
    }
  }

  async function handlePasskeySignIn() {
    setError(null);
    setPasskeyPending(true);
    try {
      const trimmed = email.trim();
      const started = await startPasskeySignIn(trimmed ? { email: trimmed } : {});
      if (!started.success) {
        setError(formatAuthError(started.userError));
        return;
      }

      const assertion = await authenticatePasskeyWithBrowser(started.options);
      const finished = await finishPasskeySignIn({ response: assertion });
      if (finished.status !== "complete") {
        setError(formatAuthError(finished.userError));
        return;
      }

      await setSession(finished.tokens);
    } catch (err) {
      setError(
        friendlyError(err, { fallback: "Não foi possível autenticar com a passkey." }).message,
      );
    } finally {
      setPasskeyPending(false);
    }
  }

  if (
    isLoading ||
    (isAuthenticated && (session === undefined || (authRequestId && authRequest === undefined)))
  ) {
    return (
      <AuthShell tenant={effectiveTenant} loginPage={loginPage} title={pageTitle}>
        <p className="text-sm text-gk-muted">Carregando sessão...</p>
      </AuthShell>
    );
  }

  if (
    isAuthenticated &&
    session &&
    !session.mfaPending &&
    authRequestId &&
    !authRequest?.requiresReauth &&
    !oidcError
  ) {
    return (
      <AuthShell tenant={effectiveTenant} loginPage={loginPage} title="Redirecionando">
        <p className="text-sm text-gk-muted">
          Concluindo autenticação para{" "}
          <strong className="text-gk-fg-strong">{authRequest?.clientName}</strong>...
        </p>
      </AuthShell>
    );
  }

  const busy = pending || passkeyPending || googlePending;

  return (
    <AuthShell
      tenant={effectiveTenant}
      loginPage={loginPage}
      title={pageTitle}
      subtitle={pageSubtitle}
    >
      <div className="grid gap-5">
        {loggedOut ? (
          <p
            role="status"
            className="rounded border border-gk-cyan/40 bg-gk-cyan/10 px-3 py-2 text-xs text-gk-cyan"
          >
            Sessão encerrada com segurança.
          </p>
        ) : null}

        {accountDeleted ? (
          <p
            role="status"
            className="rounded border border-gk-cyan/40 bg-gk-cyan/10 px-3 py-2 text-xs text-gk-cyan"
          >
            Sua conta foi excluída.
          </p>
        ) : null}

        {googleSessionRejected ? (
          <p
            role="status"
            className="rounded border border-gk-cyan/40 bg-gk-cyan/10 px-3 py-2 text-xs text-gk-cyan"
          >
            Você entrou com o Google, mas {authRequest?.clientName} pede senha ou passkey.
          </p>
        ) : null}

        {googleErrorText ? (
          <p
            role="alert"
            className="rounded border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-300"
          >
            {googleErrorText}
          </p>
        ) : null}

        {oidcError ? (
          <p
            role="alert"
            className="rounded border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-300"
          >
            {oidcError}
          </p>
        ) : null}

        <form data-gk-auth="form" onSubmit={handleSubmit} className="grid gap-4">
          <div className="grid gap-1.5">
            <Label htmlFor="login-email">E-mail</Label>
            <Input
              id="login-email"
              type="email"
              autoComplete="username webauthn"
              required
              placeholder="voce@mmlo.app"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              disabled={busy}
            />
          </div>

          <div className="grid gap-1.5">
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor="login-password">Senha</Label>
              {showResetPassword ? (
                <Link
                  to={`/reset-password${preserveSearch}`}
                  className="text-xs text-gk-muted underline-offset-4 transition-colors hover:text-gk-fg-strong hover:underline"
                >
                  Esqueci a senha
                </Link>
              ) : null}
            </div>
            <div className="relative">
              <Input
                id="login-password"
                type={showPassword ? "text" : "password"}
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                disabled={busy}
                className="pr-10"
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? "Ocultar senha" : "Mostrar senha"}
                aria-pressed={showPassword}
                disabled={busy}
                className="absolute inset-y-0 right-0 flex w-10 items-center justify-center text-gk-muted transition-colors hover:text-gk-fg-strong disabled:opacity-50"
              >
                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          {error ? (
            <p
              role="alert"
              className="rounded border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-300"
            >
              {error}
            </p>
          ) : null}

          <Button type="submit" disabled={busy} className="w-full">
            {pending ? "Entrando..." : "Entrar"}
          </Button>
        </form>

        {showPasskey ? (
          <>
            <div className="relative flex items-center justify-center">
              <span className="h-px w-full bg-white/10" />
              <span className="bg-gk-surface px-3 font-mono text-[11px] uppercase tracking-wider text-gk-muted">
                ou
              </span>
              <span className="h-px w-full bg-white/10" />
            </div>

            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => void handlePasskeySignIn()}
              className="w-full gap-2"
            >
              <KeyRound className="h-4 w-4" />
              {passkeyPending ? "Aguardando passkey..." : "Entrar com passkey"}
            </Button>
          </>
        ) : null}

        {showGoogle ? (
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() => void handleGoogleSignIn()}
            className="w-full gap-2"
          >
            <GoogleMark />
            {googlePending ? "Abrindo o Google..." : "Entrar com Google"}
          </Button>
        ) : null}

        {loginPage?.noticeTitle || loginPage?.noticeBody ? (
          <div
            data-gk-auth="notice"
            className="rounded-md border border-[var(--gk-line)] bg-[var(--gk-subtle)] px-3 py-2.5 text-xs text-[var(--gk-muted)]"
          >
            {loginPage.noticeTitle ? (
              <strong className="text-[var(--gk-fg-strong)]">{loginPage.noticeTitle} </strong>
            ) : null}
            {loginPage.noticeBody}
          </div>
        ) : null}

        {showSignupLink ? (
          <p className="text-center text-xs text-gk-muted">
            Ainda não tem conta?{" "}
            <Link
              to={`/cadastro${preserveSearch}`}
              className="font-medium text-gk-fg-strong underline-offset-4 hover:underline"
            >
              Criar conta
            </Link>
          </p>
        ) : null}
      </div>
    </AuthShell>
  );
}

/** Marca "G" do Google (cores oficiais), exigida pelas diretrizes do botão de login. */
function GoogleMark() {
  return (
    <svg aria-hidden="true" viewBox="0 0 48 48" className="h-4 w-4">
      <path
        fill="#EA4335"
        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
      />
      <path
        fill="#4285F4"
        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
      />
      <path
        fill="#FBBC05"
        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
      />
      <path
        fill="#34A853"
        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
      />
    </svg>
  );
}
