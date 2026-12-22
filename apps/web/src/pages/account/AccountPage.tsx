import { useAuthActions } from "@convex-dev/auth/react";
import { Button, GateKeyLogo, HudPanel, Input, Label, MmloLogo, SectionTitle } from "@gatekey/ui";
import { useAction, useConvexAuth, useMutation, useQuery } from "convex/react";
import {
  ArrowLeft,
  Check,
  Copy,
  Download,
  KeyRound,
  LogOut,
  MonitorSmartphone,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router";
import { ProtectedRoute } from "../../components/ProtectedRoute";
import { TemporaryBanner } from "../../components/TemporaryBanner";
import { methodLabel } from "../../lib/sessionLabels";
import { formatUntil } from "../../lib/temporarySession";
import { formatAuthError } from "../../lib/authErrors";
import { api } from "../../lib/convexApi";
import {
  copyToClipboard,
  downloadBackupCodes,
  formatMfaError,
  parseConvexError,
} from "../../lib/mfaHelpers";
import { registerPasskeyWithBrowser, type PasskeyCreationOptionsJSON } from "../../lib/webauthn";
import { formatTimestamp } from "../admin/adminUtils";
import { ProfileSection } from "./ProfileSection";
import { GoogleSection } from "./GoogleSection";
import { DeleteAccountSection } from "./DeleteAccountSection";
import { useUserLook } from "../../lib/useUserLook";

function formatPasswordError(error: {
  error: string;
  minimumLength?: number;
  maximumLength?: number;
  retryAfterMs?: number;
}): string {
  switch (error.error) {
    case "INVALID_CREDENTIALS":
      return "Senha atual incorreta.";
    case "PASSWORD_TOO_SHORT":
      return `A nova senha deve ter no mínimo ${error.minimumLength ?? 8} caracteres.`;
    case "PASSWORD_TOO_LONG":
      return `A nova senha deve ter no máximo ${error.maximumLength ?? 128} caracteres.`;
    case "PASSWORD_HAS_SURROUNDING_WHITESPACE":
      return "A nova senha não pode começar ou terminar com espaços.";
    case "PASSWORD_TOO_COMMON":
      return "Escolha uma senha menos comum.";
    case "RATE_LIMITED":
      return `Muitas tentativas. Tente novamente em ${Math.ceil((error.retryAfterMs ?? 60_000) / 1000)}s.`;
    default:
      return "Não foi possível alterar a senha.";
  }
}

function PasswordSection() {
  const changePassword = useMutation(api.auth.changePassword);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [signOutOtherSessions, setSignOutOtherSessions] = useState(true);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setSuccess(null);
    setPending(true);
    try {
      const result = await changePassword({
        currentPassword,
        newPassword,
        signOutOtherSessions,
      });
      if (!result.success) {
        setError(formatPasswordError(result.userError));
        return;
      }
      setCurrentPassword("");
      setNewPassword("");
      setSuccess("Senha alterada com sucesso.");
    } catch (err) {
      setError(parseConvexError(err).message);
    } finally {
      setPending(false);
    }
  }

  return (
    <HudPanel className="grid gap-4 p-6">
      <div className="grid gap-1">
        <SectionTitle>Alterar senha</SectionTitle>
        <p className="text-xs text-gk-muted">Atualize sua senha de acesso por e-mail.</p>
      </div>

      <form onSubmit={handleSubmit} className="grid gap-4">
        <div className="grid gap-1.5">
          <Label htmlFor="account-current-password">Senha atual</Label>
          <Input
            id="account-current-password"
            type="password"
            autoComplete="current-password"
            required
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
            disabled={pending}
          />
        </div>

        <div className="grid gap-1.5">
          <Label htmlFor="account-new-password">Nova senha</Label>
          <Input
            id="account-new-password"
            type="password"
            autoComplete="new-password"
            required
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            disabled={pending}
          />
        </div>

        <label className="flex cursor-pointer items-center gap-2 text-xs text-gk-muted">
          <input
            type="checkbox"
            checked={signOutOtherSessions}
            onChange={(e) => setSignOutOtherSessions(e.target.checked)}
            className="h-4 w-4 accent-gk-accent"
          />
          <span>Encerrar outras sessões após alterar a senha</span>
        </label>

        {error ? (
          <p
            role="alert"
            className="rounded border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-300"
          >
            {error}
          </p>
        ) : null}

        {success ? (
          <p className="rounded border border-gk-lime/40 bg-gk-lime/10 px-3 py-2 text-xs text-gk-lime">
            {success}
          </p>
        ) : null}

        <div>
          <Button type="submit" disabled={pending}>
            {pending ? "Salvando..." : "Alterar senha"}
          </Button>
        </div>
      </form>
    </HudPanel>
  );
}

function PasskeysSection({ enabled }: { enabled: boolean }) {
  const passkeys = useQuery(api.auth.listPasskeys, enabled ? {} : "skip");
  const startPasskeyRegistration = useMutation(api.auth.startPasskeyRegistration);
  const finishPasskeyRegistration = useMutation(api.auth.finishPasskeyRegistration);
  const renamePasskey = useMutation(api.auth.renamePasskey);
  const removePasskey = useMutation(api.auth.removePasskey);

  const [newName, setNewName] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleAddPasskey(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const start = await startPasskeyRegistration({});
      if (!start.success) {
        setError(formatAuthError(start.userError));
        return;
      }
      const response = await registerPasskeyWithBrowser(
        start.options as PasskeyCreationOptionsJSON,
      );
      const finish = await finishPasskeyRegistration({
        response,
        ...(newName.trim() ? { name: newName.trim() } : {}),
      });
      if (!finish.success) {
        setError(formatAuthError(finish.userError));
        return;
      }
      setNewName("");
    } catch (err) {
      setError(parseConvexError(err).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleRename(passkeyId: string) {
    if (!editName.trim()) return;
    setError(null);
    setBusy(true);
    try {
      await renamePasskey({ passkeyId, name: editName.trim() });
      setEditingId(null);
      setEditName("");
    } catch (err) {
      setError(parseConvexError(err).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleRemove(passkeyId: string) {
    setError(null);
    setBusy(true);
    try {
      await removePasskey({ passkeyId });
    } catch (err) {
      setError(parseConvexError(err).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <HudPanel className="grid gap-4 p-6">
      <div className="grid gap-1">
        <SectionTitle>Passkeys</SectionTitle>
        <p className="text-xs text-gk-muted">
          Login sem senha com biometria ou chave de segurança (dispensa MFA).
        </p>
      </div>

      <form onSubmit={handleAddPasskey} className="flex flex-col gap-2 sm:flex-row sm:items-end">
        <div className="grid flex-1 gap-1.5">
          <Label htmlFor="new-passkey-name">Nome da nova passkey (opcional)</Label>
          <Input
            id="new-passkey-name"
            placeholder="Ex.: MacBook Touch ID"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            disabled={busy}
          />
        </div>
        <Button type="submit" disabled={busy} className="gap-1.5">
          <KeyRound className="h-4 w-4" />
          Adicionar passkey
        </Button>
      </form>

      {error ? (
        <p
          role="alert"
          className="rounded border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-300"
        >
          {error}
        </p>
      ) : null}

      <div className="grid gap-2">
        {passkeys === undefined ? (
          <p className="text-xs text-gk-muted">Carregando passkeys...</p>
        ) : passkeys.length === 0 ? (
          <p className="text-xs text-gk-muted">Nenhuma passkey cadastrada.</p>
        ) : (
          passkeys.map((pk) => (
            <div
              key={pk.passkeyId}
              className="flex flex-col justify-between gap-3 rounded-lg border border-white/10 bg-gk-bg/60 p-3 sm:flex-row sm:items-center"
            >
              {editingId === pk.passkeyId ? (
                <div className="flex flex-1 items-center gap-2">
                  <Input
                    aria-label="Novo nome da passkey"
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    disabled={busy}
                  />
                  <Button
                    type="button"
                    size="sm"
                    disabled={busy}
                    onClick={() => void handleRename(pk.passkeyId)}
                  >
                    Salvar
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setEditingId(null)}
                  >
                    Cancelar
                  </Button>
                </div>
              ) : (
                <>
                  <div className="grid gap-0.5">
                    <span className="text-sm font-medium text-gk-fg-strong">
                      {pk.name || "Passkey"}
                    </span>
                    <span className="font-mono text-[11px] text-gk-muted">
                      Cadastrada em {formatTimestamp(pk.createdAt)}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={busy}
                      onClick={() => {
                        setEditingId(pk.passkeyId);
                        setEditName(pk.name ?? "");
                      }}
                    >
                      Renomear
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={busy}
                      className="text-red-300 hover:text-red-200"
                      onClick={() => void handleRemove(pk.passkeyId)}
                    >
                      <Trash2 className="mr-1 h-3.5 w-3.5" />
                      Remover
                    </Button>
                  </div>
                </>
              )}
            </div>
          ))
        )}
      </div>
    </HudPanel>
  );
}

function MfaSection({ enabled }: { enabled: boolean }) {
  const navigate = useNavigate();
  const mfaStatus = useQuery(api.mfa.status, enabled ? {} : "skip");
  const regenerateBackupCodes = useAction(api.mfa.regenerateBackupCodes);
  const disableTotp = useAction(api.mfa.disableTotp);

  const [newBackupCodes, setNewBackupCodes] = useState<string[] | null>(null);
  const [copiedBackup, setCopiedBackup] = useState(false);
  const [showDisable, setShowDisable] = useState(false);
  const [disableCode, setDisableCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleRegenerate() {
    setError(null);
    setBusy(true);
    try {
      const res = await regenerateBackupCodes({});
      setNewBackupCodes(res.backupCodes);
    } catch (err) {
      setError(formatMfaError(err).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleDisable(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await disableTotp({ code: disableCode.trim() });
      setShowDisable(false);
      setDisableCode("");
      setNewBackupCodes(null);
    } catch (err) {
      setError(formatMfaError(err).message);
    } finally {
      setBusy(false);
    }
  }

  const policyLabel =
    mfaStatus?.policy === "required"
      ? "Obrigatório"
      : mfaStatus?.policy === "off"
        ? "Desligado"
        : "Opcional";

  return (
    <HudPanel className="grid gap-4 p-6">
      <div className="grid gap-1">
        <SectionTitle>Verificação em duas etapas (MFA)</SectionTitle>
        <p className="text-xs text-gk-muted">Autenticador TOTP e códigos de recuperação.</p>
      </div>

      {!mfaStatus ? (
        <p className="text-xs text-gk-muted">Carregando estado do MFA...</p>
      ) : (
        <div className="grid gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-white/10 bg-gk-bg/60 p-3">
            <div className="grid gap-1">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-gk-cyan" />
                <span className="text-sm font-medium text-gk-fg-strong">
                  TOTP {mfaStatus.totpEnabled ? "Ativo" : "Inativo"}
                </span>
                <span className="rounded border border-white/15 px-2 py-0.5 font-mono text-[10px] uppercase text-gk-muted">
                  Política: {policyLabel}
                </span>
              </div>
              {mfaStatus.totpEnabled ? (
                <p className="font-mono text-xs text-gk-muted">
                  {mfaStatus.backupCodesRemaining} códigos de recuperação restantes
                </p>
              ) : null}
            </div>

            {mfaStatus.totpEnabled ? (
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onClick={() => void handleRegenerate()}
                >
                  Regenerar códigos
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={busy}
                  className="text-red-300 hover:text-red-200"
                  onClick={() => {
                    setShowDisable((prev) => !prev);
                    setError(null);
                  }}
                >
                  Desativar MFA
                </Button>
              </div>
            ) : mfaStatus.policy === "off" ? (
              <span className="text-xs text-gk-muted">Desligado pela organização</span>
            ) : (
              <Button
                type="button"
                size="sm"
                onClick={() => navigate("/mfa/cadastrar", { state: { from: "/conta" } })}
              >
                Ativar MFA (TOTP)
              </Button>
            )}
          </div>

          {newBackupCodes ? (
            <div className="grid gap-3 rounded-lg border border-gk-lime/35 bg-gk-lime/5 p-4">
              <p className="text-xs font-medium text-gk-lime">
                Novos códigos de recuperação (exibidos uma única vez; os anteriores foram
                invalidados):
              </p>
              <ul className="grid grid-cols-2 gap-2 font-mono text-xs text-gk-fg-strong sm:grid-cols-5">
                {newBackupCodes.map((c) => (
                  <li
                    key={c}
                    className="rounded border border-white/10 bg-gk-bg/80 px-2 py-1 text-center"
                  >
                    {c}
                  </li>
                ))}
              </ul>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="gap-1.5"
                  onClick={async () => {
                    const ok = await copyToClipboard(newBackupCodes.join("\n"));
                    if (ok) {
                      setCopiedBackup(true);
                      setTimeout(() => setCopiedBackup(false), 2000);
                    }
                  }}
                >
                  {copiedBackup ? (
                    <Check className="h-3.5 w-3.5" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                  {copiedBackup ? "Copiado!" : "Copiar códigos"}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="gap-1.5"
                  onClick={() => downloadBackupCodes(newBackupCodes)}
                >
                  <Download className="h-3.5 w-3.5" />
                  Baixar .txt
                </Button>
              </div>
            </div>
          ) : null}

          {showDisable ? (
            <form
              onSubmit={handleDisable}
              className="grid gap-3 rounded-lg border border-red-500/30 bg-red-500/5 p-4"
            >
              <div className="grid gap-1.5">
                <Label htmlFor="disable-mfa-code">
                  Código para desativar (TOTP ou código de recuperação)
                </Label>
                <Input
                  id="disable-mfa-code"
                  placeholder="000000 ou xxxxx-xxxxx"
                  required
                  value={disableCode}
                  onChange={(e) => setDisableCode(e.target.value)}
                  disabled={busy}
                />
              </div>
              <div className="flex gap-2">
                <Button type="submit" size="sm" disabled={busy}>
                  {busy ? "Desativando..." : "Confirmar desativação"}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setShowDisable(false)}
                >
                  Cancelar
                </Button>
              </div>
            </form>
          ) : null}

          {error ? (
            <p
              role="alert"
              className="rounded border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-300"
            >
              {error}
            </p>
          ) : null}
        </div>
      )}
    </HudPanel>
  );
}

function SessionsSection({ enabled }: { enabled: boolean }) {
  const sessions = useQuery(api.account.sessions.list, enabled ? {} : "skip");
  const revokeSession = useMutation(api.account.sessions.revoke);
  const signOutAll = useMutation(api.account.sessions.signOutAll);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleRevoke(sessionId: string) {
    setError(null);
    setBusy(true);
    try {
      await revokeSession({ sessionId });
    } catch (err) {
      setError(parseConvexError(err).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleSignOutAll() {
    setError(null);
    setBusy(true);
    try {
      await signOutAll({});
    } catch (err) {
      setError(parseConvexError(err).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <HudPanel className="grid gap-4 p-6">
      <div className="flex flex-wrap items-start justify-between gap-3 sm:flex-nowrap">
        <div className="grid gap-1">
          <SectionTitle>Sessões ativas</SectionTitle>
          <p className="text-xs text-gk-muted">
            Gerencie onde sua conta está conectada. No celular, use a{" "}
            <Link to="/celular" className="text-gk-fg-strong underline underline-offset-4">
              área do celular
            </Link>{" "}
            para liberar logins e dar mais tempo.
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={busy}
          className="shrink-0 gap-1.5 text-red-300 hover:text-red-200"
          onClick={() => void handleSignOutAll()}
        >
          <LogOut className="h-3.5 w-3.5" />
          Sair de todos
        </Button>
      </div>

      {error ? (
        <p
          role="alert"
          className="rounded border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-300"
        >
          {error}
        </p>
      ) : null}

      <div className="grid gap-2">
        {sessions === undefined ? (
          <p className="text-xs text-gk-muted">Carregando sessões...</p>
        ) : sessions.length === 0 ? (
          <p className="text-xs text-gk-muted">Nenhuma sessão ativa.</p>
        ) : (
          sessions.map((item) => (
            <div
              key={item.sessionId}
              className="flex flex-col justify-between gap-3 rounded-lg border border-white/10 bg-gk-bg/60 p-3 sm:flex-row sm:items-center"
            >
              <div className="flex items-start gap-3">
                <MonitorSmartphone className="mt-0.5 h-4 w-4 text-gk-accent" />
                <div className="grid gap-0.5">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-medium text-gk-fg-strong">
                      {item.device
                        ? `${item.device} · ${methodLabel(item.authMethod)}`
                        : methodLabel(item.authMethod)}
                    </span>
                    {item.isCurrent ? (
                      <span className="rounded border border-gk-lime/40 bg-gk-lime/10 px-2 py-0.5 font-mono text-[10px] uppercase text-gk-lime">
                        Sessão atual
                      </span>
                    ) : null}
                  </div>
                  <span className="font-mono text-[11px] text-gk-muted">
                    Iniciada em {formatTimestamp(item.creationTime)} · Último refresh{" "}
                    {formatTimestamp(item.lastRefreshedAt)}
                    {item.temporaryUntil !== undefined
                      ? ` · Termina ${formatUntil(item.temporaryUntil)}`
                      : ""}
                  </span>
                </div>
              </div>

              {!item.isCurrent ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={busy}
                  onClick={() => void handleRevoke(item.sessionId)}
                >
                  Encerrar
                </Button>
              ) : null}
            </div>
          ))
        )}
      </div>
    </HudPanel>
  );
}

export function AccountPage() {
  const navigate = useNavigate();
  const { isAuthenticated } = useConvexAuth();
  const { signOut } = useAuthActions();
  const session = useQuery(api.auth.getCurrentSession, isAuthenticated ? {} : "skip");
  useUserLook();
  const temporary = session?.temporaryUntil !== undefined;
  const queriesEnabled = Boolean(isAuthenticated && session && !session.mfaPending);

  return (
    <ProtectedRoute>
      <div className="relative min-h-screen overflow-hidden bg-gk-bg px-4 py-8 text-gk-fg sm:px-8">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_20%_10%,color-mix(in_srgb,var(--gk-accent,#b670f8)_14%,transparent),transparent_45%),radial-gradient(circle_at_85%_75%,color-mix(in_srgb,var(--gk-cyan,#22d3ee)_10%,transparent),transparent_45%)]"
        />

        <div className="relative z-10 mx-auto flex w-full max-w-3xl flex-col gap-6">
          <header className="flex flex-wrap items-center justify-between gap-4 border-b border-white/10 pb-4">
            <div className="flex items-center gap-4">
              <GateKeyLogo variant="lockup-horizontal" tone="color" className="h-8" />
              <div className="grid">
                <h1 className="gk-title-comment font-mono text-lg font-bold text-gk-fg-strong">
                  Minha conta
                </h1>
                <span className="font-mono text-xs text-gk-muted">{session?.email ?? "—"}</span>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="gap-1.5"
                onClick={() => navigate("/admin")}
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Painel
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="gap-1.5 text-gk-muted hover:text-gk-fg-strong"
                onClick={() => void signOut()}
              >
                <LogOut className="h-3.5 w-3.5" />
                Sair
              </Button>
            </div>
          </header>

          {session?.temporaryUntil !== undefined ? (
            <TemporaryBanner until={session.temporaryUntil} />
          ) : null}
          <ProfileSection enabled={queriesEnabled} />
          {temporary ? (
            <p className="text-sm text-gk-muted">
              Senha, e-mail, passkeys, verificação em duas etapas, Google e exclusão da conta não
              mudam numa sessão temporária. Faça isso pelo celular ou no seu computador.
            </p>
          ) : (
            <>
              <PasswordSection />
              <PasskeysSection enabled={queriesEnabled} />
              <GoogleSection enabled={queriesEnabled} />
              <MfaSection enabled={queriesEnabled} />
            </>
          )}
          <SessionsSection enabled={queriesEnabled} />
          {temporary ? null : <DeleteAccountSection />}

          <footer className="flex items-center justify-center gap-2 pt-4 text-xs text-gk-muted/80">
            <span className="font-mono tracking-wide">desenvolvido por</span>
            <MmloLogo className="h-3.5 text-gk-fg-strong/80" />
          </footer>
        </div>
      </div>
    </ProtectedRoute>
  );
}
