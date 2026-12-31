import { useAuthActions } from "@convex-dev/auth/react";
import { AuthShell, Button, Input, Label } from "@gatekey/ui";
import { useAction, useConvexAuth, useQuery } from "convex/react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Navigate, useLocation, useNavigate } from "react-router";
import { AuthLoading } from "../../components/AuthLoading";
import { useAppBrand } from "../../lib/appBrand";
import { api } from "../../lib/convexApi";
import { setLoginNotice } from "../../lib/loginNotice";
import { formatMfaError } from "../../lib/mfaHelpers";
import { getRedirectTarget } from "../../lib/redirect";

export function MfaVerifyPage() {
  const brand = useAppBrand();
  const shell = { tenant: brand?.tenant, loginPage: brand?.loginPage, titleOnMobile: true };
  const location = useLocation();
  const navigate = useNavigate();
  const { isAuthenticated, isLoading } = useConvexAuth();
  const { signOut } = useAuthActions();

  const session = useQuery(api.auth.getCurrentSession, isAuthenticated ? {} : "skip");
  const verifyChallenge = useAction(api.mfa.verifyChallenge);

  const [mode, setMode] = useState<"totp" | "backup">("totp");
  const [code, setCode] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [retryAfter, setRetryAfter] = useState<number>(0);
  const [lockedUntil, setLockedUntil] = useState<number | null>(null);
  const status = useQuery(api.mfa.status, isAuthenticated ? {} : "skip");
  const lockUntil = lockedUntil ?? status?.lockedUntil ?? null;
  const [now, setNow] = useState(() => Date.now());
  const locked = lockUntil !== null && lockUntil > now;

  // Libera o formulário sozinho quando o bloqueio vence.
  useEffect(() => {
    if (lockUntil === null) return;
    const timer = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, [lockUntil]);

  const originRoute = getRedirectTarget(location);

  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    if (retryAfter <= 0) return;
    const timer = setInterval(() => {
      setRetryAfter((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [retryAfter]);

  if (!brand) return <AuthLoading />;

  if (isLoading || (isAuthenticated && session === undefined)) {
    return (
      <AuthShell {...shell} title="Verificação em duas etapas">
        <p className="text-sm text-gk-muted">Carregando sessão...</p>
      </AuthShell>
    );
  }

  if (!isAuthenticated) {
    return <Navigate to="/login" state={{ from: location.pathname + location.search }} replace />;
  }

  if (session?.mfaStatus === "enroll_required") {
    return <Navigate to="/mfa/cadastrar" state={{ from: originRoute }} replace />;
  }

  if (session && !session.mfaPending) {
    return <Navigate to={originRoute} replace />;
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setPending(true);
    try {
      await verifyChallenge({ code: code.trim() });
      // A sessão reativa pode já ter saído desta tela; navegar de novo desfaria o passo seguinte.
      if (mounted.current) navigate(originRoute, { replace: true });
    } catch (err) {
      const formatted = formatMfaError(err);
      if (formatted.sessionEnded) {
        setLoginNotice(formatted.message);
        await signOut();
        navigate("/login", { replace: true, state: { from: originRoute } });
        return;
      }
      setError(formatted.message);
      if (formatted.lockedUntil !== undefined) setLockedUntil(formatted.lockedUntil);
      if (formatted.retryAfter !== undefined) {
        setRetryAfter(formatted.retryAfter);
      }
    } finally {
      setPending(false);
    }
  }

  const displayError =
    retryAfter > 0
      ? `Muitas tentativas. Tente novamente em ${retryAfter}s.`
      : locked && !error
        ? `Verificação bloqueada até ${new Date(lockUntil).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })} por excesso de tentativas. Enviamos um e-mail explicando como recuperar o acesso.`
        : error;

  return (
    <AuthShell
      {...shell}
      title="Verificação em duas etapas"
      subtitle={
        mode === "totp"
          ? "Digite o código de 6 dígitos do seu aplicativo autenticador."
          : "Digite um dos seus códigos de recuperação (xxxxx-xxxxx)."
      }
    >
      <form onSubmit={handleSubmit} className="grid gap-4">
        <div className="grid gap-1.5">
          <Label htmlFor="mfa-verify-code">
            {mode === "totp" ? "Código de 6 dígitos" : "Código de recuperação"}
          </Label>
          <Input
            id="mfa-verify-code"
            type="text"
            inputMode={mode === "totp" ? "numeric" : "text"}
            autoComplete={mode === "totp" ? "one-time-code" : "off"}
            placeholder={mode === "totp" ? "000000" : "xxxxx-xxxxx"}
            required
            value={code}
            onChange={(e) => setCode(e.target.value)}
            disabled={pending || retryAfter > 0 || locked}
          />
        </div>

        {displayError ? (
          <p
            role="alert"
            className="rounded border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-300"
          >
            {displayError}
          </p>
        ) : null}

        <Button type="submit" disabled={pending || retryAfter > 0 || locked} className="w-full">
          {pending ? "Verificando..." : "Verificar"}
        </Button>

        <div className="flex items-center justify-between border-t border-white/10 pt-3">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="text-xs text-gk-cyan"
            onClick={() => {
              setMode((m) => (m === "totp" ? "backup" : "totp"));
              setCode("");
              setError(null);
            }}
          >
            {mode === "totp" ? "Usar código de recuperação" : "Usar código do autenticador"}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="text-xs text-gk-muted"
            onClick={() => void signOut()}
          >
            Sair
          </Button>
        </div>
      </form>
    </AuthShell>
  );
}
