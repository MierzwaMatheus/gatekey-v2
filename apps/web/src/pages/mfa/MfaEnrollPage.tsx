import { useAuthActions } from "@convex-dev/auth/react";
import { AuthShell, Button, Input, Label } from "@gatekey/ui";
import { useAction, useConvexAuth, useMutation, useQuery } from "convex/react";
import { Check, Copy, Download, RefreshCw } from "lucide-react";
import QRCode from "qrcode";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Navigate, useLocation, useNavigate } from "react-router";
import { AuthLoading } from "../../components/AuthLoading";
import { useAppBrand } from "../../lib/appBrand";
import { api } from "../../lib/convexApi";
import { copyToClipboard, downloadBackupCodes, formatMfaError } from "../../lib/mfaHelpers";
import { getRedirectTarget } from "../../lib/redirect";

/** Estado de navegação quando o cadastro foi pedido por um app que exige MFA (#30). */
type AppMfaState = { authRequestId?: unknown; appName?: unknown };

function readAppMfa(state: unknown): { authRequestId: string; appName: string } | null {
  if (!state || typeof state !== "object") return null;
  const { authRequestId, appName } = state as AppMfaState;
  if (typeof authRequestId !== "string" || authRequestId === "") return null;
  return { authRequestId, appName: typeof appName === "string" ? appName : "app" };
}

type EnrollmentData = {
  secret: string;
  otpauthUri: string;
  expiresAt: number;
};

export function MfaEnrollPage() {
  const brand = useAppBrand();
  const shell = { tenant: brand?.tenant, loginPage: brand?.loginPage, titleOnMobile: true };
  const location = useLocation();
  const navigate = useNavigate();
  const { isAuthenticated, isLoading } = useConvexAuth();
  const { signOut } = useAuthActions();

  const session = useQuery(api.auth.getCurrentSession, isAuthenticated ? {} : "skip");
  const mfaStatus = useQuery(api.mfa.status, isAuthenticated ? {} : "skip");
  const startTotpEnrollment = useAction(api.mfa.startTotpEnrollment);
  const confirmTotpEnrollment = useAction(api.mfa.confirmTotpEnrollment);
  const denyForAppMfa = useMutation(api.oidc.authorize.denyForAppMfa);
  const appMfa = readAppMfa(location.state);
  const appRequestId = appMfa?.authRequestId;
  const [leaving, setLeaving] = useState(false);

  const [enrollment, setEnrollment] = useState<EnrollmentData | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [copiedSecret, setCopiedSecret] = useState(false);
  const [backupCodes, setBackupCodes] = useState<string[] | null>(null);
  const [copiedBackup, setCopiedBackup] = useState(false);
  const [acknowledged, setAcknowledged] = useState(false);
  const startedRef = useRef(false);

  const originRoute = getRedirectTarget(location);

  const beginEnrollment = useCallback(async () => {
    setError(null);
    setStarting(true);
    try {
      const data = await startTotpEnrollment(appRequestId ? { authRequestId: appRequestId } : {});
      setEnrollment(data);
      const url = await QRCode.toDataURL(data.otpauthUri, {
        width: 200,
        margin: 2,
        color: { dark: "#0A0A0A", light: "#FFFFFF" },
      });
      setQrDataUrl(url);
    } catch (err) {
      setError(formatMfaError(err).message);
    } finally {
      setStarting(false);
    }
  }, [startTotpEnrollment, appRequestId]);

  useEffect(() => {
    if (
      !isAuthenticated ||
      !session ||
      !mfaStatus ||
      session.mfaStatus === "pending" ||
      mfaStatus.totpEnabled ||
      (mfaStatus.policy === "off" && !appRequestId) ||
      backupCodes !== null ||
      startedRef.current
    ) {
      return;
    }
    startedRef.current = true;
    void beginEnrollment();
  }, [isAuthenticated, session, mfaStatus, backupCodes, beginEnrollment, appRequestId]);

  if (!brand) return <AuthLoading />;

  if (isLoading || (isAuthenticated && (session === undefined || mfaStatus === undefined))) {
    return (
      <AuthShell {...shell} title="Verificação em duas etapas">
        <p className="text-sm text-gk-muted">Carregando sessão...</p>
      </AuthShell>
    );
  }

  if (!isAuthenticated) {
    return <Navigate to="/login" state={{ from: location.pathname + location.search }} replace />;
  }

  if (session?.mfaStatus === "pending") {
    return <Navigate to="/mfa/verificar" state={{ from: originRoute }} replace />;
  }

  // Ao confirmar, o status muda antes de a resposta trazer os códigos de recuperação: espera por eles.
  if (mfaStatus?.totpEnabled && backupCodes === null && !confirming) {
    return <Navigate to={originRoute} replace />;
  }

  if (backupCodes !== null) {
    return (
      <AuthShell
        {...shell}
        title="Códigos de recuperação"
        subtitle="Guarde estes 10 códigos em local seguro. Eles são exibidos uma única vez."
      >
        <div className="grid gap-4">
          <div className="rounded-lg border border-gk-lime/35 bg-gk-lime/10 p-3 text-xs text-gk-lime">
            Cada código funciona uma única vez caso você perca acesso ao aplicativo autenticador.
          </div>

          <ul
            aria-label="Códigos de recuperação"
            className="grid grid-cols-2 gap-2 rounded-lg border border-white/10 bg-gk-bg/80 p-3 font-mono text-xs text-gk-fg-strong"
          >
            {backupCodes.map((item) => (
              <li
                key={item}
                className="rounded border border-white/10 bg-white/5 px-2.5 py-1.5 text-center"
              >
                {item}
              </li>
            ))}
          </ul>

          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="flex-1 gap-1.5"
              onClick={async () => {
                const ok = await copyToClipboard(backupCodes.join("\n"));
                if (ok) {
                  setCopiedBackup(true);
                  setTimeout(() => setCopiedBackup(false), 2000);
                }
              }}
            >
              {copiedBackup ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              {copiedBackup ? "Copiado!" : "Copiar códigos"}
            </Button>

            <Button
              type="button"
              variant="outline"
              size="sm"
              className="flex-1 gap-1.5"
              onClick={() => downloadBackupCodes(backupCodes)}
            >
              <Download className="h-3.5 w-3.5" />
              Baixar .txt
            </Button>
          </div>

          <label className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-white/10 bg-white/5 px-3 py-2.5 text-xs text-gk-fg">
            <input
              type="checkbox"
              checked={acknowledged}
              onChange={(e) => setAcknowledged(e.target.checked)}
              className="h-4 w-4 accent-gk-accent"
            />
            <span>Guardei os códigos de recuperação em local seguro</span>
          </label>

          <Button
            type="button"
            disabled={!acknowledged}
            onClick={() => navigate(originRoute, { replace: true })}
            className="w-full"
          >
            Continuar
          </Button>
        </div>
      </AuthShell>
    );
  }

  async function handleConfirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setConfirming(true);
    try {
      const result = await confirmTotpEnrollment({
        code: code.trim(),
        ...(appRequestId ? { authRequestId: appRequestId } : {}),
      });
      setBackupCodes(result.backupCodes);
    } catch (err) {
      setError(formatMfaError(err).message);
    } finally {
      setConfirming(false);
    }
  }

  async function handleBackToApp() {
    if (!appRequestId) return;
    setError(null);
    setLeaving(true);
    try {
      const res = await denyForAppMfa({ requestId: appRequestId });
      window.location.assign(res.redirectUrl);
    } catch (err) {
      setError(formatMfaError(err).message);
      setLeaving(false);
    }
  }

  return (
    <AuthShell
      {...shell}
      title="Ativar MFA (TOTP)"
      subtitle="Escaneie o QR code com seu aplicativo autenticador ou digite a chave manualmente."
    >
      <div className="grid gap-5">
        {appMfa ? (
          <div className="rounded-lg border border-gk-cyan/35 bg-gk-cyan/10 p-3 text-xs text-gk-fg">
            O {appMfa.appName} exige a verificação em duas etapas. Cadastre o código para entrar.
          </div>
        ) : null}

        {starting && !enrollment ? (
          <p className="text-center text-sm text-gk-muted">Gerando chave TOTP...</p>
        ) : null}

        {qrDataUrl ? (
          <div className="flex justify-center">
            <div className="rounded-xl border border-white/15 bg-white p-2.5 shadow-sm">
              <img
                src={qrDataUrl}
                alt="QR code para aplicativo autenticador"
                className="h-44 w-44"
              />
            </div>
          </div>
        ) : null}

        {enrollment ? (
          <div className="grid gap-1.5">
            <span className="font-mono text-[11px] uppercase tracking-wider text-gk-muted">
              Chave manual (Base32)
            </span>
            <div className="flex items-center justify-between gap-2 rounded-lg border border-white/12 bg-gk-bg/80 px-3 py-2">
              <code className="break-all font-mono text-xs text-gk-cyan">{enrollment.secret}</code>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="shrink-0 gap-1 text-xs"
                onClick={async () => {
                  const ok = await copyToClipboard(enrollment.secret);
                  if (ok) {
                    setCopiedSecret(true);
                    setTimeout(() => setCopiedSecret(false), 2000);
                  }
                }}
              >
                {copiedSecret ? (
                  <Check className="h-3.5 w-3.5" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
                {copiedSecret ? "Copiado" : "Copiar"}
              </Button>
            </div>
          </div>
        ) : null}

        <form onSubmit={handleConfirm} className="grid gap-4">
          <div className="grid gap-1.5">
            <Label htmlFor="mfa-enroll-code">Código de confirmação (6 dígitos)</Label>
            <Input
              id="mfa-enroll-code"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              placeholder="000000"
              required
              value={code}
              onChange={(e) => setCode(e.target.value)}
              disabled={confirming || starting}
            />
          </div>

          {error ? (
            <p
              role="alert"
              className="rounded border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-300"
            >
              {error}
            </p>
          ) : null}

          <Button type="submit" disabled={confirming || starting || !enrollment} className="w-full">
            {confirming ? "Confirmando..." : "Confirmar e ativar"}
          </Button>
        </form>

        <div className="flex items-center justify-between border-t border-white/10 pt-3">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="gap-1.5 text-xs text-gk-muted"
            disabled={starting || confirming}
            onClick={() => void beginEnrollment()}
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Gerar novo QR code
          </Button>
          {appMfa ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="text-xs text-gk-muted"
              disabled={leaving || confirming}
              onClick={() => void handleBackToApp()}
            >
              Voltar ao app
            </Button>
          ) : (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="text-xs text-gk-muted"
              onClick={() => void signOut()}
            >
              Sair
            </Button>
          )}
        </div>
      </div>
    </AuthShell>
  );
}
