import { useAuthActions } from "@convex-dev/auth/react";
import { Button, GateKeyLogo, HudPanel, SectionTitle } from "@gatekey/ui";
import { useAction, useConvexAuth, useMutation, useQuery } from "convex/react";
import { Download, Fingerprint, LogOut, MonitorSmartphone } from "lucide-react";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Link } from "react-router";
import { DurationPicker } from "../../components/DurationPicker";
import { ProtectedRoute } from "../../components/ProtectedRoute";
import { TemporaryBanner } from "../../components/TemporaryBanner";
import { api, type Id } from "../../lib/convexApi";
import { friendlyError } from "../../lib/friendlyErrors";
import { isPhone } from "../../lib/fingerprintInvite";
import { canInstall, install, isInstalled, subscribeInstall } from "../../lib/install";
import { methodLabel } from "../../lib/sessionLabels";
import { DEFAULT_TEMPORARY_MINUTES, formatUntil } from "../../lib/temporarySession";
import { useRegisterPasskey } from "../../lib/useRegisterPasskey";
import { useUserLook } from "../../lib/useUserLook";
import { authenticatePasskeyWithBrowser } from "../../lib/webauthn";
import { formatTimestamp } from "../admin/adminUtils";

function ErrorText({ children }: { children: string | null }) {
  if (!children) return null;
  return (
    <p
      role="alert"
      className="rounded border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-300"
    >
      {children}
    </p>
  );
}

/** Segundos até `until`, atualizados a cada segundo. */
function useSecondsLeft(until: number | undefined): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (until === undefined) return;
    const tick = () => setNow(Date.now());
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [until]);
  return until === undefined ? 0 : Math.max(0, Math.ceil((until - now) / 1000));
}

function useProof() {
  const startProof = useMutation(api.phoneLogin.startProof);
  return async () => await authenticatePasskeyWithBrowser(await startProof({}));
}

function ReleaseSection() {
  const prove = useProof();
  const createCode = useAction(api.phoneLogin.createCode);
  const decide = useMutation(api.phoneLogin.decide);
  const passkeys = useQuery(api.auth.listPasskeys, {});
  const register = useRegisterPasskey();
  const [request, setRequest] = useState<{
    requestId: Id<"phoneLogins">;
    code: string;
    expiresAt: number;
  } | null>(null);
  const status = useQuery(
    api.phoneLogin.phoneStatus,
    request ? { requestId: request.requestId } : "skip",
  );
  const [minutes, setMinutes] = useState<number | null>(DEFAULT_TEMPORARY_MINUTES);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const secondsLeft = useSecondsLeft(status?.expiresAt ?? request?.expiresAt);

  async function run(action: () => Promise<void>) {
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      await action();
    } catch (err) {
      setError(friendlyError(err, { fallback: "Não foi possível ler a digital." }).message);
    } finally {
      setBusy(false);
    }
  }

  const handleRegister = () =>
    run(async () => {
      const message = await register("Celular");
      if (message) setError(message);
      else setNotice("Digital cadastrada.");
    });

  const handleCreate = () =>
    run(async () => {
      setMinutes(DEFAULT_TEMPORARY_MINUTES);
      setRequest(await createCode({ response: await prove() }));
    });

  const handleDecide = (approve: boolean) =>
    run(async () => {
      if (!request) return;
      await decide({ requestId: request.requestId, approve, ...(approve ? { minutes } : {}) });
      setRequest(null);
      setNotice(approve ? "Login liberado no computador." : "Login recusado.");
    });

  const claimed = request !== null && status?.status === "claimed";
  const expired = request !== null && secondsLeft === 0;

  return (
    <HudPanel className="grid gap-4 p-5">
      <SectionTitle>Liberar login</SectionTitle>

      {passkeys !== undefined && passkeys.length === 0 ? (
        <>
          <p className="text-sm text-gk-muted">
            Cadastre a digital deste celular. É ela que confirma que é você.
          </p>
          <Button
            type="button"
            size="lg"
            disabled={busy}
            onClick={() => void handleRegister()}
            className="w-full gap-2"
          >
            <Fingerprint className="h-5 w-5" />
            {busy ? "Aguardando a digital..." : "Cadastrar a digital"}
          </Button>
        </>
      ) : claimed && !expired ? (
        <>
          <div className="grid gap-1">
            <p className="text-sm text-gk-fg">Este aparelho quer entrar na sua conta:</p>
            <p className="text-lg font-semibold text-gk-fg-strong">
              {status?.device ?? "Aparelho não identificado"}
            </p>
          </div>
          <DurationPicker value={minutes} onChange={setMinutes} allowPermanent disabled={busy} />
          <div className="grid grid-cols-2 gap-3">
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => void handleDecide(false)}
            >
              Recusar
            </Button>
            <Button type="button" disabled={busy} onClick={() => void handleDecide(true)}>
              Liberar
            </Button>
          </div>
        </>
      ) : request && !expired ? (
        <div className="grid gap-2 text-center">
          <p className="text-sm text-gk-muted">
            No computador, escolha “Entrar com o celular” e digite:
          </p>
          <p className="py-2 font-mono text-4xl font-bold tracking-wider text-gk-fg-strong">
            {request.code.slice(0, 4)} {request.code.slice(4)}
          </p>
          <p className="text-xs text-gk-muted">Vale por mais {secondsLeft} s</p>
        </div>
      ) : (
        <>
          <p className="text-sm text-gk-muted">
            Gere um código e digite no computador em que você quer entrar.
          </p>
          <Button
            type="button"
            size="lg"
            disabled={busy || passkeys === undefined}
            onClick={() => void handleCreate()}
            className="w-full gap-2"
          >
            <Fingerprint className="h-5 w-5" />
            {busy ? "Aguardando a digital..." : "Gerar código"}
          </Button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleRegister()}
            className="min-h-10 text-xs text-gk-muted underline-offset-4 hover:underline"
          >
            A digital deste celular ainda não está cadastrada? Cadastrar
          </button>
        </>
      )}

      {expired ? <p className="text-xs text-gk-muted">O código venceu. Gere outro.</p> : null}
      {notice ? (
        <p role="status" className="text-sm text-gk-lime">
          {notice}
        </p>
      ) : null}
      <ErrorText>{error}</ErrorText>
    </HudPanel>
  );
}

function OpenSessionsSection({ canExtend }: { canExtend: boolean }) {
  const prove = useProof();
  const sessions = useQuery(api.account.sessions.list, {});
  const revoke = useMutation(api.account.sessions.revoke);
  const extend = useMutation(api.phoneLogin.extendSession);
  const [extending, setExtending] = useState<string | null>(null);
  const [minutes, setMinutes] = useState(DEFAULT_TEMPORARY_MINUTES);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(action: () => Promise<unknown>) {
    setError(null);
    setBusy(true);
    try {
      await action();
      setExtending(null);
    } catch (err) {
      setError(friendlyError(err, { fallback: "Não foi possível ler a digital." }).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <HudPanel className="grid gap-4 p-5">
      <SectionTitle>Sessões abertas</SectionTitle>
      <ErrorText>{error}</ErrorText>
      {sessions === undefined ? (
        <p className="text-xs text-gk-muted">Carregando sessões...</p>
      ) : (
        sessions.map((item) => (
          <div
            key={item.sessionId}
            className="grid gap-3 rounded-lg border border-white/10 bg-gk-bg/60 p-3"
          >
            <div className="flex items-start gap-3">
              <MonitorSmartphone className="mt-0.5 h-4 w-4 shrink-0 text-gk-accent" />
              <div className="grid gap-0.5">
                <span className="text-sm font-medium text-gk-fg-strong">
                  {item.device ?? methodLabel(item.authMethod)}
                  {item.isCurrent ? " (este celular)" : ""}
                </span>
                <span className="text-xs text-gk-muted">
                  {item.temporaryUntil !== undefined
                    ? `Termina ${formatUntil(item.temporaryUntil)}`
                    : `Aberta em ${formatTimestamp(item.creationTime)}`}
                </span>
              </div>
            </div>
            {item.isCurrent ? null : (
              <div className="grid grid-cols-2 gap-2">
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy}
                  className="text-red-300 hover:text-red-200"
                  onClick={() => void run(() => revoke({ sessionId: item.sessionId }))}
                >
                  Encerrar
                </Button>
                {canExtend && item.temporaryUntil !== undefined ? (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={busy}
                    onClick={() =>
                      setExtending(extending === item.sessionId ? null : item.sessionId)
                    }
                  >
                    Dar mais tempo
                  </Button>
                ) : null}
              </div>
            )}
            {extending === item.sessionId ? (
              <div className="grid gap-2">
                <DurationPicker
                  label="Quanto tempo a mais"
                  value={minutes}
                  onChange={(value) => setMinutes(value ?? DEFAULT_TEMPORARY_MINUTES)}
                  disabled={busy}
                />
                <Button
                  type="button"
                  disabled={busy}
                  className="gap-2"
                  onClick={() =>
                    void run(async () =>
                      extend({ sessionId: item.sessionId, minutes, response: await prove() }),
                    )
                  }
                >
                  <Fingerprint className="h-4 w-4" />
                  Confirmar com a digital
                </Button>
              </div>
            ) : null}
          </div>
        ))
      )}
    </HudPanel>
  );
}

function InstallHint() {
  const available = useSyncExternalStore(subscribeInstall, canInstall);
  if (isInstalled() || !isPhone()) return null;
  if (available) {
    return (
      <Button type="button" variant="outline" className="gap-2" onClick={() => void install()}>
        <Download className="h-4 w-4" />
        Instalar no celular
      </Button>
    );
  }
  return (
    <p className="text-center text-xs text-gk-muted">
      Para abrir como app: no menu do navegador, toque em “Adicionar à tela de início”.
    </p>
  );
}

function PhoneContent() {
  const { isAuthenticated } = useConvexAuth();
  const session = useQuery(api.auth.getCurrentSession, isAuthenticated ? {} : "skip");
  useUserLook();
  if (!session) return null;
  const temporary = session.temporaryUntil !== undefined;
  return (
    <>
      {session.temporaryUntil !== undefined ? (
        <>
          <TemporaryBanner until={session.temporaryUntil} />
          <p className="text-sm text-gk-muted">
            Uma sessão temporária não libera outros logins. Abra esta página no seu celular.
          </p>
        </>
      ) : (
        <ReleaseSection />
      )}
      <OpenSessionsSection canExtend={!temporary} />
    </>
  );
}

/** Área do celular (#31): liberar login e cuidar das sessões abertas. É a tela do app instalado. */
export function PhonePage() {
  const { signOut } = useAuthActions();
  return (
    <ProtectedRoute>
      <div className="min-h-screen bg-gk-bg px-4 pb-10 pt-6 text-gk-fg">
        <div className="mx-auto grid w-full max-w-md gap-5">
          <header className="flex items-center justify-between gap-3">
            <h1 className="sr-only">GateKey no celular</h1>
            <GateKeyLogo variant="lockup-horizontal" tone="color" className="h-8" />
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="gap-1.5 text-gk-muted"
              onClick={() => void signOut()}
            >
              <LogOut className="h-3.5 w-3.5" />
              Sair
            </Button>
          </header>
          <PhoneContent />
          <InstallHint />
          {isInstalled() ? null : (
            <Link
              to="/admin"
              className="text-center text-xs text-gk-muted underline-offset-4 hover:underline"
            >
              Abrir o painel completo
            </Link>
          )}
        </div>
      </div>
    </ProtectedRoute>
  );
}
