import { useAuthActions } from "@convex-dev/auth/react";
import { AuthShell, Button, Input, Label } from "@gatekey/ui";
import { useAction, useConvexAuth, useQuery } from "convex/react";
import { Check, Copy, Download, RefreshCw } from "lucide-react";
import QRCode from "qrcode";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Navigate, useLocation, useNavigate } from "react-router";
import { api } from "../../lib/convexApi";
import { copyToClipboard, downloadBackupCodes, formatMfaError } from "../../lib/mfaHelpers";
import { getRedirectTarget } from "../../lib/redirect";

type EnrollmentData = {
  secret: string;
  otpauthUri: string;
  expiresAt: number;
};

export function MfaEnrollPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const { isAuthenticated, isLoading } = useConvexAuth();
  const { signOut } = useAuthActions();

  const session = useQuery(api.auth.getCurrentSession, isAuthenticated ? {} : "skip");
  const mfaStatus = useQuery(api.mfa.status, isAuthenticated ? {} : "skip");
  const startTotpEnrollment = useAction(api.mfa.startTotpEnrollment);
  const confirmTotpEnrollment = useAction(api.mfa.confirmTotpEnrollment);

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
      const data = await startTotpEnrollment({});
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
  }, [startTotpEnrollment]);

  useEffect(() => {
    if (
      !isAuthenticated ||
      !session ||
      !mfaStatus ||
      session.mfaStatus === "pending" ||
      mfaStatus.totpEnabled ||
      mfaStatus.policy === "off" ||
      backupCodes !== null ||
      startedRef.current
    ) {
      return;
    }
    startedRef.current = true;
    void beginEnrollment();
  }, [isAuthenticated, session, mfaStatus, backupCodes, beginEnrollment]);

  if (isLoading || (isAuthenticated && (session === undefined || mfaStatus === undefined))) {
    return (
      <AuthShell title="Verificação em duas etapas">
        <p className="text-sm text-gk-muted">Carregando sessão...</p>
      </AuthShell>
    );
  }

  if (!isAuthenticated) {
    return (
      <Navigate to="/admin/entrar" state={{ from: location.pathname + location.search }} replace />
    );
  }

  if (session?.mfaStatus === "pending") {
    return <Navigate to="/mfa/verificar" state={{ from: originRoute }} replace />;
  }

  if (mfaStatus?.totpEnabled && backupCodes === null) {
    return <Navigate to={originRoute} replace />;
  }

  if (backupCodes !== null) {
    return (
      <AuthShell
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
      const result = await confirmTotpEnrollment({ code: code.trim() });
      setBackupCodes(result.backupCodes);
    } catch (err) {
      setError(formatMfaError(err).message);
    } finally {
      setConfirming(false);
    }
  }

  return (
    <AuthShell
      title="Ativar MFA (TOTP)"
      subtitle="Escaneie o QR code com seu aplicativo autenticador ou digite a chave manualmente."
    >
      <div className="grid gap-5">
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
      </div>
    </AuthShell>
  );
}
