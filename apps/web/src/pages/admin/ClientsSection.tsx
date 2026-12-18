import {
  Button,
  buttonVariants,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  HudPanel,
  Input,
  Label,
  SectionTitle,
} from "@gatekey/ui";
import { useAction, useMutation } from "convex/react";
import { Copy, KeyRound, Pencil, Plus, Users } from "lucide-react";
import { Link } from "react-router";
import { useState, type FormEvent } from "react";
import { api } from "../../lib/convexApi";
import { useAdminContext } from "./AdminContext";
import { useTenantClients } from "./ClientSelector";
import {
  ClientLoginPageFields,
  buildBrandingPayload,
  buildLoginPagePayload,
  emptyLoginPageDraft,
  toLoginPageDraft,
  type ClientLoginPageDraft,
} from "./ClientLoginPageFields";
import { formatError, splitLinesOrCommas } from "./adminUtils";

type ClientType = "public" | "confidential";
type SignupMode = "invite" | "open";
type UserPrefsMode = "shared" | "own" | "off";

/** Sugere o ID a partir do nome: "App Financeiro" → "app-financeiro", "MY·SHORT" → "myshort". */
export function suggestPublicId(name: string): string {
  return name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim()
    .replace(/[\s_]+/g, "-")
    .replace(/[^a-z0-9-]/g, "")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40)
    .replace(/-$/, "");
}

export function ClientsSection() {
  const { selectedTenantId, selectedTenant, notify } = useAdminContext();
  const { clients } = useTenantClients();
  const createClient = useAction(api.admin.clients.create);
  const updateClient = useMutation(api.admin.clients.update);
  const rotateSecret = useAction(api.admin.clients.rotateSecret);
  const rotateServerSecret = useAction(api.admin.clients.rotateServerSecret);
  const removeServerSecret = useAction(api.admin.clients.removeServerSecret);
  // Tenant com MFA obrigatório trava o login com Google nos apps dele (#28).
  const googleLocked = selectedTenant?.mfaPolicy === "required";
  // MFA por app (#30) só vale com o tenant em opcional; fora disso a chave fica salva, sem efeito.
  const appMfaLock =
    selectedTenant?.mfaPolicy === "off"
      ? "Sem efeito: o tenant está com a verificação em duas etapas desligada."
      : selectedTenant?.mfaPolicy === "required"
        ? "Sem efeito: o tenant já exige a verificação em duas etapas de todos."
        : null;

  const [createOpen, setCreateOpen] = useState(false);
  const [editing, setEditing] = useState<(typeof clients)[number] | null>(null);
  const [revealedSecret, setRevealedSecret] = useState<{
    clientId: string;
    secret: string;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Create form state
  const [name, setName] = useState("");
  const [publicId, setPublicId] = useState("");
  const [publicIdTouched, setPublicIdTouched] = useState(false);
  const [type, setType] = useState<ClientType>("public");
  const [redirectUris, setRedirectUris] = useState("");
  const [postLogoutUris, setPostLogoutUris] = useState("");
  const [webOrigins, setWebOrigins] = useState("+");
  const [backchannelLogoutUri, setBackchannelLogoutUri] = useState("");
  const [backchannelOnGrantChange, setBackchannelOnGrantChange] = useState(false);
  const [allowGoogleLogin, setAllowGoogleLogin] = useState(false);
  const [requireMfa, setRequireMfa] = useState(false);
  const [signupMode, setSignupMode] = useState<SignupMode>("invite");
  const [defaultProfile, setDefaultProfile] = useState("");
  const [userPrefsMode, setUserPrefsMode] = useState<UserPrefsMode>("shared");
  const [accessTtl, setAccessTtl] = useState("");
  const [refreshIdle, setRefreshIdle] = useState("");
  const [refreshMax, setRefreshMax] = useState("");
  const [loginPageDraft, setLoginPageDraft] = useState<ClientLoginPageDraft>(emptyLoginPageDraft);

  // Edit form state
  const [editDisabled, setEditDisabled] = useState(false);

  function resetForm() {
    setName("");
    setPublicId("");
    setPublicIdTouched(false);
    setType("public");
    setRedirectUris("");
    setPostLogoutUris("");
    setWebOrigins("+");
    setBackchannelLogoutUri("");
    setBackchannelOnGrantChange(false);
    setAllowGoogleLogin(false);
    setRequireMfa(false);
    setSignupMode("invite");
    setDefaultProfile("");
    setUserPrefsMode("shared");
    setAccessTtl("");
    setRefreshIdle("");
    setRefreshMax("");
    setLoginPageDraft(emptyLoginPageDraft());
    setError(null);
  }

  function buildSessionPatch() {
    const patch: {
      accessTokenTtlSec?: number;
      refreshIdleSec?: number;
      refreshMaxSec?: number;
    } = {};
    if (accessTtl.trim()) patch.accessTokenTtlSec = Number(accessTtl);
    if (refreshIdle.trim()) patch.refreshIdleSec = Number(refreshIdle);
    if (refreshMax.trim()) patch.refreshMaxSec = Number(refreshMax);
    return Object.keys(patch).length > 0 ? patch : undefined;
  }

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    if (!selectedTenantId) return;
    setSaving(true);
    setError(null);
    try {
      const res = await createClient({
        tenantId: selectedTenantId,
        name: name.trim(),
        publicId: publicId.trim(),
        type,
        redirectUris: splitLinesOrCommas(redirectUris),
        postLogoutRedirectUris: splitLinesOrCommas(postLogoutUris),
        webOrigins: splitLinesOrCommas(webOrigins),
        backchannelLogoutUri: backchannelLogoutUri.trim() || undefined,
        backchannelOnGrantChange: backchannelOnGrantChange || undefined,
        allowGoogleLogin: (allowGoogleLogin && !googleLocked) || undefined,
        requireMfa: requireMfa || undefined,
        signupMode,
        defaultProfile:
          signupMode === "open" && defaultProfile.trim() ? defaultProfile.trim() : undefined,
        userPrefsMode,
        session: buildSessionPatch(),
        branding: buildBrandingPayload(loginPageDraft),
        loginPage: buildLoginPagePayload(loginPageDraft, false) ?? undefined,
      });
      setCreateOpen(false);
      resetForm();
      if (res.secret) {
        setRevealedSecret({ clientId: res.clientId, secret: res.secret });
      }
      notify("Client criado", res.clientId);
    } catch (err) {
      setError(formatError(err));
    } finally {
      setSaving(false);
    }
  }

  function openEdit(client: (typeof clients)[number]) {
    setEditing(client);
    setName(client.name);
    setPublicId(client.clientId);
    setPublicIdTouched(true);
    setRedirectUris(client.redirectUris.join("\n"));
    setPostLogoutUris(client.postLogoutRedirectUris.join("\n"));
    setWebOrigins((client.webOrigins ?? []).join("\n"));
    setBackchannelLogoutUri(client.backchannelLogoutUri ?? "");
    setBackchannelOnGrantChange(client.backchannelOnGrantChange ?? false);
    setAllowGoogleLogin(client.allowGoogleLogin ?? false);
    setRequireMfa(client.requireMfa ?? false);
    setSignupMode(client.signupMode);
    setDefaultProfile(client.defaultProfile ?? "");
    setUserPrefsMode(client.userPrefsMode);
    setAccessTtl(client.session?.accessTokenTtlSec?.toString() ?? "");
    setRefreshIdle(client.session?.refreshIdleSec?.toString() ?? "");
    setRefreshMax(client.session?.refreshMaxSec?.toString() ?? "");
    setLoginPageDraft(toLoginPageDraft(client.branding, client.loginPage));
    setEditDisabled(client.disabled);
    setError(null);
  }

  async function handleUpdate(e: FormEvent) {
    e.preventDefault();
    if (!editing) return;
    setSaving(true);
    setError(null);
    try {
      await updateClient({
        clientId: editing._id,
        name: name.trim(),
        publicId: publicId.trim(),
        redirectUris: splitLinesOrCommas(redirectUris),
        postLogoutRedirectUris: splitLinesOrCommas(postLogoutUris),
        webOrigins: splitLinesOrCommas(webOrigins),
        backchannelLogoutUri: backchannelLogoutUri.trim() || null,
        backchannelOnGrantChange,
        // Com o tenant travando, só desligar é aceito pelo servidor.
        allowGoogleLogin: googleLocked ? (allowGoogleLogin ? undefined : false) : allowGoogleLogin,
        requireMfa,
        signupMode,
        defaultProfile:
          signupMode === "open" && defaultProfile.trim() ? defaultProfile.trim() : null,
        userPrefsMode,
        session: buildSessionPatch(),
        branding: buildBrandingPayload(loginPageDraft),
        loginPage: buildLoginPagePayload(loginPageDraft, true),
        disabled: editDisabled,
      });
      setEditing(null);
      resetForm();
      notify("Client atualizado");
    } catch (err) {
      setError(formatError(err));
    } finally {
      setSaving(false);
    }
  }

  async function handleRotateSecret(client: (typeof clients)[number]) {
    try {
      const { secret } = await rotateSecret({ clientId: client._id });
      setRevealedSecret({ clientId: client.clientId, secret });
      notify("Secret rotacionado");
    } catch (err) {
      notify("Erro ao rotacionar secret", formatError(err));
    }
  }

  async function handleServerSecret(client: (typeof clients)[number]) {
    try {
      const { secret } = await rotateServerSecret({ clientId: client._id });
      setRevealedSecret({ clientId: client.clientId, secret });
      notify("Credencial de servidor gerada", "O backend do app pode ler os acessos dos usuários.");
    } catch (err) {
      notify("Erro ao gerar a credencial", formatError(err));
    }
  }

  async function handleRemoveServerSecret(client: (typeof clients)[number]) {
    try {
      await removeServerSecret({ clientId: client._id });
      notify("Credencial de servidor removida");
    } catch (err) {
      notify("Erro ao remover a credencial", formatError(err));
    }
  }

  return (
    <div className="grid gap-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <SectionTitle>Clients</SectionTitle>
        <Button
          size="sm"
          disabled={!selectedTenantId}
          onClick={() => {
            resetForm();
            setCreateOpen(true);
          }}
        >
          <Plus className="mr-1.5 h-4 w-4" />
          Novo client
        </Button>
      </div>

      {clients.length === 0 ? (
        <HudPanel className="p-6 text-sm text-gk-muted">
          Nenhum client cadastrado neste tenant.
        </HudPanel>
      ) : (
        <div className="grid gap-3">
          {clients.map((client) => (
            <HudPanel
              key={client._id}
              className="flex flex-wrap items-center justify-between gap-4 p-4"
            >
              <div className="grid gap-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-gk-fg-strong">{client.name}</span>
                  <code className="rounded border border-white/15 bg-white/5 px-2 py-0.5 font-mono text-xs text-gk-accent-2">
                    {client.clientId}
                  </code>
                  <span className="rounded border border-white/10 px-2 py-0.5 font-mono text-[11px] text-gk-muted">
                    {client.type}
                  </span>
                  {client.disabled ? (
                    <span className="rounded border border-red-500/40 bg-red-500/10 px-2 py-0.5 font-mono text-[11px] text-red-300">
                      desativado
                    </span>
                  ) : null}
                </div>
                <p className="font-mono text-xs text-gk-muted">
                  signup: {client.signupMode}
                  {client.defaultProfile ? ` (${client.defaultProfile})` : ""} · prefs:{" "}
                  {client.userPrefsMode} · redirects: {client.redirectUris.length}
                </p>
              </div>

              <div className="flex items-center gap-2">
                {client.type === "confidential" ? (
                  <Button variant="ghost" size="sm" onClick={() => void handleRotateSecret(client)}>
                    <KeyRound className="mr-1.5 h-3.5 w-3.5" />
                    Rotacionar secret
                  </Button>
                ) : (
                  <>
                    <Button
                      variant="ghost"
                      size="sm"
                      title="Segredo que só o backend do app usa para ler os acessos dos usuários no GateKey"
                      onClick={() => void handleServerSecret(client)}
                    >
                      <KeyRound className="mr-1.5 h-3.5 w-3.5" />
                      {client.hasServerSecret
                        ? "Trocar credencial de servidor"
                        : "Credencial de servidor"}
                    </Button>
                    {client.hasServerSecret ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => void handleRemoveServerSecret(client)}
                      >
                        Remover credencial
                      </Button>
                    ) : null}
                  </>
                )}
                <Link
                  to={`/admin/clients/${client._id}/acessos`}
                  className={buttonVariants({ variant: "ghost", size: "sm" })}
                >
                  <Users className="mr-1.5 h-3.5 w-3.5" />
                  Liberar acesso em lote
                </Link>
                <Button variant="outline" size="sm" onClick={() => openEdit(client)}>
                  <Pencil className="mr-1.5 h-3.5 w-3.5" />
                  Editar
                </Button>
              </div>
            </HudPanel>
          ))}
        </div>
      )}

      {/* Secret exibido uma única vez */}
      <Dialog
        open={revealedSecret !== null}
        onOpenChange={(open) => !open && setRevealedSecret(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Client secret gerado</DialogTitle>
            <DialogDescription>
              Copie o secret agora — ele não será exibido novamente.
            </DialogDescription>
          </DialogHeader>
          {revealedSecret ? (
            <div className="grid gap-3">
              <p className="font-mono text-xs text-gk-muted">
                client_id: <span className="text-gk-fg-strong">{revealedSecret.clientId}</span>
              </p>
              <div className="flex items-center gap-2 rounded border border-gk-accent/40 bg-black/40 p-3">
                <code className="flex-1 break-all font-mono text-xs text-gk-accent-lime">
                  {revealedSecret.secret}
                </code>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    void navigator.clipboard?.writeText(revealedSecret.secret);
                    notify("Secret copiado");
                  }}
                >
                  <Copy className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>
          ) : null}
          <DialogFooter>
            <Button onClick={() => setRevealedSecret(null)}>Entendi</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Criar / Editar */}
      <Dialog
        open={createOpen || editing !== null}
        onOpenChange={(open) => {
          if (!open) {
            setCreateOpen(false);
            setEditing(null);
          }
        }}
      >
        <DialogContent className="max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editing ? `Editar ${editing.name}` : "Novo client"}</DialogTitle>
          </DialogHeader>
          <form onSubmit={editing ? handleUpdate : handleCreate} className="grid gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor="client-name">Nome</Label>
              <Input
                id="client-name"
                required
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  if (!publicIdTouched) setPublicId(suggestPublicId(e.target.value));
                }}
              />
            </div>

            <div className="grid gap-1.5">
              <Label htmlFor="client-public-id">ID do app</Label>
              <Input
                id="client-public-id"
                required
                value={publicId}
                pattern="[a-z0-9][a-z0-9-]{0,38}[a-z0-9]"
                className="font-mono"
                onChange={(e) => {
                  setPublicIdTouched(true);
                  setPublicId(e.target.value.toLowerCase());
                }}
              />
              <p className="text-xs text-gk-muted">
                Vai na URL de login e no token (client_id). Minúsculas, números e hífen.
              </p>
              {editing && publicId.trim() !== editing.clientId ? (
                <p className="text-xs text-amber-300">
                  Trocar o ID faz os apps configurados com "{editing.clientId}" pararem de logar até
                  serem atualizados.
                </p>
              ) : null}
            </div>

            {!editing ? (
              <div className="grid gap-1.5">
                <Label htmlFor="client-type">Tipo</Label>
                <select
                  id="client-type"
                  value={type}
                  onChange={(e) => setType(e.target.value as ClientType)}
                  className="h-10 rounded-md border border-white/15 bg-gk-surface px-3 text-sm text-gk-fg-strong"
                >
                  <option value="public">Público (SPA / CLI)</option>
                  <option value="confidential">Confidencial (backend)</option>
                </select>
              </div>
            ) : null}

            <div className="grid gap-1.5">
              <Label htmlFor="client-redirects">Redirect URIs (uma por linha)</Label>
              <textarea
                id="client-redirects"
                required
                rows={3}
                placeholder="https://app.mmlo.app/callback"
                value={redirectUris}
                onChange={(e) => setRedirectUris(e.target.value)}
                className="rounded-md border border-white/15 bg-gk-surface p-2.5 font-mono text-xs text-gk-fg-strong focus:border-gk-accent focus:outline-none"
              />
            </div>

            <div className="grid gap-1.5">
              <Label htmlFor="client-logout-redirects">Post-logout Redirect URIs</Label>
              <textarea
                id="client-logout-redirects"
                rows={2}
                value={postLogoutUris}
                onChange={(e) => setPostLogoutUris(e.target.value)}
                className="rounded-md border border-white/15 bg-gk-surface p-2.5 font-mono text-xs text-gk-fg-strong focus:border-gk-accent focus:outline-none"
              />
            </div>

            <div className="grid gap-1.5">
              <Label htmlFor="client-web-origins">Origens web (CORS)</Label>
              <textarea
                id="client-web-origins"
                rows={2}
                value={webOrigins}
                onChange={(e) => setWebOrigins(e.target.value)}
                className="rounded-md border border-white/15 bg-gk-surface p-2.5 font-mono text-xs text-gk-fg-strong focus:border-gk-accent focus:outline-none"
              />
              <p className="text-xs text-gk-muted">
                "+" libera as origens das Redirect URIs. Vazio bloqueia o login feito pelo navegador
                do app.
              </p>
            </div>

            <div className="grid gap-1.5">
              <Label htmlFor="client-backchannel-logout">URL de back-channel logout</Label>
              <Input
                id="client-backchannel-logout"
                value={backchannelLogoutUri}
                onChange={(e) => setBackchannelLogoutUri(e.target.value)}
                placeholder="https://meu-app.convex.site/gatekey/logout"
                className="font-mono text-xs"
              />
              <p className="text-xs text-gk-muted">
                Opcional. Quando a pessoa perde o acesso ao app (suspensão, remoção do acesso), o
                GateKey avisa este endereço na hora para o app recusar o token dela. Só https (http
                em localhost).
              </p>
              <label className="flex items-center gap-2 text-sm text-gk-fg">
                <input
                  type="checkbox"
                  checked={backchannelOnGrantChange}
                  onChange={(e) => setBackchannelOnGrantChange(e.target.checked)}
                />
                Avisar também quando o perfil ou os acessos mudam
              </label>
              <p className="text-xs text-gk-muted">
                O app renova o token na hora e a pessoa continua logada. Ligue só depois de o app
                usar o SDK novo (com reautenticação no GateKeyAccessBoundary).
              </p>
            </div>

            <div className="grid gap-1.5">
              <label className="flex items-center gap-2 text-sm text-gk-fg">
                <input
                  type="checkbox"
                  checked={allowGoogleLogin && !googleLocked}
                  disabled={googleLocked}
                  onChange={(e) => setAllowGoogleLogin(e.target.checked)}
                />
                Aceitar login com Google
              </label>
              <p className="text-xs text-gk-muted">
                {googleLocked
                  ? "Travado: o tenant exige verificação em duas etapas, e o login com Google não pede código."
                  : "Quem entra pelo Google não passa pelo código de verificação em duas etapas. Ao ligar, o app assume esse risco."}
              </p>
            </div>

            <div className="grid gap-1.5">
              <label className="flex items-center gap-2 text-sm text-gk-fg">
                <input
                  type="checkbox"
                  checked={requireMfa}
                  disabled={appMfaLock !== null}
                  onChange={(e) => setRequireMfa(e.target.checked)}
                />
                Exigir verificação em duas etapas neste app
              </label>
              <p className="text-xs text-gk-muted">
                {appMfaLock ??
                  "Quem entrou só com senha e não tem o código cadastrado é levado a cadastrar antes de entrar no app. Passkey e Google passam direto."}
              </p>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="grid gap-1.5">
                <Label htmlFor="client-signup">Modo de acesso</Label>
                <select
                  id="client-signup"
                  value={signupMode}
                  onChange={(e) => setSignupMode(e.target.value as SignupMode)}
                  className="h-10 rounded-md border border-white/15 bg-gk-surface px-3 text-sm text-gk-fg-strong"
                >
                  <option value="invite">Somente convite (invite)</option>
                  <option value="open">Aberto (open)</option>
                </select>
              </div>

              <div className="grid gap-1.5">
                <Label htmlFor="client-prefs">User Prefs</Label>
                <select
                  id="client-prefs"
                  value={userPrefsMode}
                  onChange={(e) => setUserPrefsMode(e.target.value as UserPrefsMode)}
                  className="h-10 rounded-md border border-white/15 bg-gk-surface px-3 text-sm text-gk-fg-strong"
                >
                  <option value="shared">Compartilhado (shared)</option>
                  <option value="own">Próprio (own)</option>
                  <option value="off">Desligado (off)</option>
                </select>
              </div>
            </div>

            {signupMode === "open" ? (
              <div className="grid gap-1.5">
                <Label htmlFor="client-default-profile">Perfil padrão (opcional)</Label>
                <Input
                  id="client-default-profile"
                  placeholder="viewer"
                  value={defaultProfile}
                  onChange={(e) => setDefaultProfile(e.target.value)}
                />
              </div>
            ) : null}

            <div className="grid grid-cols-3 gap-2">
              <div className="grid gap-1">
                <Label htmlFor="client-ttl">Access (s)</Label>
                <Input
                  id="client-ttl"
                  type="number"
                  placeholder="300"
                  value={accessTtl}
                  onChange={(e) => setAccessTtl(e.target.value)}
                />
              </div>
              <div className="grid gap-1">
                <Label htmlFor="client-idle">Refresh idle (s)</Label>
                <Input
                  id="client-idle"
                  type="number"
                  placeholder="604800"
                  value={refreshIdle}
                  onChange={(e) => setRefreshIdle(e.target.value)}
                />
              </div>
              <div className="grid gap-1">
                <Label htmlFor="client-max">Refresh máx (s)</Label>
                <Input
                  id="client-max"
                  type="number"
                  placeholder="2592000"
                  value={refreshMax}
                  onChange={(e) => setRefreshMax(e.target.value)}
                />
              </div>
            </div>

            <ClientLoginPageFields value={loginPageDraft} onChange={setLoginPageDraft} />

            {editing ? (
              <label className="flex items-center gap-2 text-sm text-gk-fg">
                <input
                  type="checkbox"
                  checked={editDisabled}
                  onChange={(e) => setEditDisabled(e.target.checked)}
                />
                Client desativado
              </label>
            ) : null}

            {error ? <p className="text-xs text-red-400">{error}</p> : null}

            <DialogFooter>
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  setCreateOpen(false);
                  setEditing(null);
                }}
              >
                Cancelar
              </Button>
              <Button type="submit" disabled={saving}>
                {saving ? "Salvando..." : editing ? "Salvar" : "Criar client"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
