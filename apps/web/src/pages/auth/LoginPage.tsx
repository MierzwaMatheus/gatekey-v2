import { useSignInWithEmailPassword } from "@convex-dev/auth/methods/email-password/react";
import { useOauth } from "@convex-dev/auth/methods/oauth/react";
import { useSignInWithGoogle } from "@convex-dev/auth/methods/google/react";
import { useAuthActions } from "@convex-dev/auth/react";
import { AuthShell, Button, Input, Label } from "@gatekey/ui";
import { useConvexAuth, useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { Eye, EyeOff, KeyRound, Smartphone } from "lucide-react";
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
import { AuthLoading } from "../../components/AuthLoading";
import { GoogleMark } from "../../components/GoogleMark";
import { devicePasskeyEmail, forgetDevicePasskey } from "../../lib/devicePasskey";
import { authenticatePasskeyWithBrowser } from "../../lib/webauthn";
import {
  clearPasswordLogin,
  dismissFingerprintInvite,
  hasPlatformAuthenticator,
  markPasswordLogin,
  mayInviteFingerprint,
} from "../../lib/fingerprintInvite";
import {
  clearTemporaryChoice,
  DEFAULT_TEMPORARY_MINUTES,
  readTemporaryChoice,
  saveTemporaryChoice,
} from "../../lib/temporarySession";
import { DurationPicker } from "../../components/DurationPicker";
import { FingerprintInvite } from "./FingerprintInvite";
import { PhoneSignIn } from "./PhoneSignIn";

type AuthRequest = NonNullable<FunctionReturnType<typeof api.oidc.authorize.getAuthRequest>>;

export function LoginPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const { isAuthenticated, isLoading } = useConvexAuth();
  const { setSession, signOut } = useAuthActions();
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
  // Pedido em conclusão. O servidor o encerra na mesma transação em que responde, então a consulta
  // reativa pode virar null antes da resposta: até ela chegar (e o navegador sair), a tela usa esta
  // cópia. Sem isso, aparecia "pedido expirado" e a marca do app sumia num login que deu certo.
  const [completing, setCompleting] = useState<AuthRequest | null>(null);
  const authRequestId = completing?.requestId ?? urlAuthRequestId ?? storedPending?.requestId;
  const tenantSlugHint = urlTenantSlug ?? storedPending?.tenant;

  const session = useQuery(api.auth.getCurrentSession, isAuthenticated ? {} : "skip");
  const liveAuthRequest = useQuery(
    api.oidc.authorize.getAuthRequest,
    authRequestId ? { requestId: authRequestId } : "skip",
  );
  const authRequest = completing ?? liveAuthRequest;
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
  const startTemporary = useMutation(api.account.temporary.start);
  const [notMine, setNotMine] = useState(false);
  const [minutes, setMinutes] = useState<number>(DEFAULT_TEMPORARY_MINUTES);
  const [phoneMode, setPhoneMode] = useState(false);
  const startingTemporaryRef = useRef(false);
  const [temporaryFailed, setTemporaryFailed] = useState(false);

  // "Este computador não é meu" (#31): a sessão que acabou de abrir ganha prazo antes de
  // qualquer outro passo. Se não der, sai da conta: nunca deixa uma sessão normal aberta.
  const temporaryChoice = session ? readTemporaryChoice() : null;
  const needsTemporary =
    !!session &&
    temporaryChoice !== null &&
    session.sessionId !== temporaryChoice.replaces &&
    session.temporaryUntil === undefined;
  const temporaryMinutes = temporaryChoice?.minutes;

  useEffect(() => {
    if (session?.temporaryUntil !== undefined) clearTemporaryChoice();
  }, [session]);

  useEffect(() => {
    if (!needsTemporary || temporaryMinutes === undefined || temporaryFailed) return;
    if (startingTemporaryRef.current) return;
    startingTemporaryRef.current = true;
    startTemporary({ minutes: temporaryMinutes })
      .catch(async () => {
        try {
          await signOut();
          clearTemporaryChoice();
          setError("Não foi possível abrir a sessão temporária. Entre de novo.");
        } catch {
          // Nem o prazo nem a saída deram certo: fica parado aqui, com a escolha guardada.
          setTemporaryFailed(true);
        }
      })
      .finally(() => {
        startingTemporaryRef.current = false;
      });
  }, [needsTemporary, temporaryMinutes, temporaryFailed, startTemporary, signOut]);

  // Convite para cadastrar a digital, logo depois de entrar com senha no celular (#31).
  const [invite, setInvite] = useState<"checking" | "show" | "no">("checking");
  const canInvite =
    !!session &&
    !session.mfaPending &&
    !needsTemporary &&
    session.temporaryUntil === undefined &&
    session.authMethod === "emailPassword" &&
    mayInviteFingerprint(session.userId);
  useEffect(() => {
    if (!canInvite) return;
    let live = true;
    void hasPlatformAuthenticator().then((ok) => {
      if (live) setInvite(ok ? "show" : "no");
    });
    return () => {
      live = false;
    };
  }, [canInvite]);
  const invitePending = canInvite && invite !== "no";

  const completingOidcRef = useRef(false);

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
    if (needsTemporary) return;
    navigate("/mfa/cadastrar", {
      state: { from: fullPath, authRequestId, appName: authRequest.clientName },
      replace: true,
    });
  }, [authRequestId, authRequest, session, needsTemporary, fullPath, navigate]);

  useEffect(() => {
    if (isLoading || !isAuthenticated || session === undefined || session === null) {
      return;
    }
    if (needsTemporary) return;

    if (session.mfaStatus === "enroll_required") {
      navigate("/mfa/cadastrar", { state: { from: fullPath }, replace: true });
      return;
    }
    if (session.mfaStatus === "pending") {
      navigate("/mfa/verificar", { state: { from: fullPath }, replace: true });
      return;
    }

    if (invitePending) return;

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
    setCompleting(authRequest);
    setOidcError(null);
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
        setCompleting(null);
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
    needsTemporary,
    invitePending,
    authRequestId,
    authRequest,
    completeAuthorization,
    navigate,
    target,
    fullPath,
  ]);

  if (authRequestId && authRequest === null) {
    return (
      <Navigate
        to={`/erro?code=invalid_request${
          tenantSlugHint ? `&tenant=${encodeURIComponent(tenantSlugHint)}` : ""
        }`}
        replace
      />
    );
  }

  /** Guarda a escolha antes de entrar: ela espera a sessão nova abrir. */
  function rememberChoice() {
    if (notMine) saveTemporaryChoice({ minutes, replaces: session?.sessionId ?? null });
    else clearTemporaryChoice();
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    rememberChoice();
    markPasswordLogin();
    const result = await signIn({ email: email.trim(), password });
    if (result.status !== "complete") {
      clearTemporaryChoice();
      clearPasswordLogin();
      setError(formatAuthError(result.userError));
    }
  }

  async function handleGoogleSignIn() {
    setError(null);
    setGooglePending(true);
    rememberChoice();
    clearPasswordLogin();
    // Volta para esta mesma URL (mantém o pedido do app); o provider conclui sozinho na volta.
    const result = await signInWithGoogle({ redirectTo: window.location.href });
    if (result.status !== "redirect") {
      clearTemporaryChoice();
      setGooglePending(false);
      setError("Não foi possível abrir o login do Google.");
    }
  }

  async function handlePasskeySignIn() {
    setError(null);
    setPasskeyPending(true);
    rememberChoice();
    clearPasswordLogin();
    let signedIn = false;
    try {
      // Digital presa a este aparelho só responde quando o site diz de quem ela é.
      const trimmed = email.trim() || devicePasskeyEmail();
      const started = await startPasskeySignIn(trimmed ? { email: trimmed } : {});
      if (!started.success) {
        if (started.userError.error === "EMAIL_NOT_FOUND") forgetDevicePasskey();
        setError(formatAuthError(started.userError));
        return;
      }

      const assertion = await authenticatePasskeyWithBrowser(started.options);
      const finished = await finishPasskeySignIn({ response: assertion });
      if (finished.status !== "complete") {
        setError(formatAuthError(finished.userError));
        return;
      }

      signedIn = true;
      await setSession(finished.tokens);
    } catch (err) {
      setError(
        friendlyError(err, { fallback: "Não foi possível autenticar com a passkey." }).message,
      );
    } finally {
      if (!signedIn) clearTemporaryChoice();
      setPasskeyPending(false);
    }
  }

  const brandPending = authRequestId
    ? authRequest === undefined
    : !!tenantSlugHint && tenantBranding === undefined;
  if (brandPending) return <AuthLoading />;

  if (needsTemporary && temporaryFailed) {
    return (
      <AuthShell tenant={effectiveTenant} loginPage={loginPage} title={pageTitle}>
        <div className="grid gap-4">
          <p role="alert" className="text-sm text-gk-danger">
            Não foi possível abrir a sessão temporária. Confira a internet e tente de novo.
          </p>
          <Button type="button" onClick={() => setTemporaryFailed(false)}>
            Tentar de novo
          </Button>
        </div>
      </AuthShell>
    );
  }

  if (
    isLoading ||
    needsTemporary ||
    (canInvite && invite === "checking") ||
    (isAuthenticated && session === undefined)
  ) {
    return (
      <AuthShell tenant={effectiveTenant} loginPage={loginPage} title={pageTitle}>
        <p className="text-sm text-gk-muted">Carregando sessão...</p>
      </AuthShell>
    );
  }

  if (canInvite && invite === "show" && session) {
    return (
      <AuthShell tenant={effectiveTenant} loginPage={loginPage} title="Entrar com a digital">
        <FingerprintInvite
          onDone={() => {
            dismissFingerprintInvite(session.userId);
            setInvite("no");
          }}
        />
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

  if (phoneMode) {
    return (
      <AuthShell tenant={effectiveTenant} loginPage={loginPage} title="Entrar com o celular">
        <PhoneSignIn onCancel={() => setPhoneMode(false)} />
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

          <div className="grid gap-2">
            <label className="flex cursor-pointer items-center gap-2 text-xs text-gk-muted">
              <input
                type="checkbox"
                checked={notMine}
                onChange={(e) => setNotMine(e.target.checked)}
                disabled={busy}
                className="h-4 w-4 accent-gk-accent"
              />
              <span>Este computador não é meu</span>
            </label>
            {notMine ? (
              <>
                <DurationPicker
                  value={minutes}
                  onChange={(value) => setMinutes(value ?? DEFAULT_TEMPORARY_MINUTES)}
                  disabled={busy}
                />
                <p className="text-xs text-gk-muted">
                  A sessão termina sozinha nesse tempo e não mexe na segurança da conta.
                </p>
              </>
            ) : null}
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

            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => {
                setError(null);
                clearTemporaryChoice();
                clearPasswordLogin();
                setPhoneMode(true);
              }}
              className="w-full gap-2"
            >
              <Smartphone className="h-4 w-4" />
              Entrar com o celular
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
