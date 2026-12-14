import {
  Button,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  HudPanel,
  Input,
  Label,
  SectionTitle,
  SheetContent,
} from "@gatekey/ui";
import { useAction, useMutation, useQuery } from "convex/react";
import { LockOpen, Mail, Search, Shield, UserPlus } from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";
import { api, type Id } from "../../lib/convexApi";
import { useAdminContext } from "./AdminContext";
import { DelegatedUsersView } from "./DelegatedUsersView";
import { UserAppAccessCard, type GrantInput } from "./UserAppAccessCard";
import { formatError, formatTimestamp } from "./adminUtils";

type Selected =
  { kind: "user"; userId: Id<"users"> } | { kind: "invite"; inviteId: Id<"tenantInvites"> } | null;

/**
 * Tela central de usuários do tenant (#26): a lista de pessoas (e convidados) e, ao clicar,
 * o painel lateral com todos os apps, cada um configurado pelo JSON dele.
 */
export function UsersSection() {
  const { selectedTenantId, notify } = useAdminContext();
  const tenantId = selectedTenantId as Id<"tenants"> | null;
  const users = useQuery(api.admin.users.listByTenant, tenantId ? { tenantId } : "skip");
  const invites = useQuery(api.admin.users.listInvites, tenantId ? { tenantId } : "skip");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<Selected>(null);
  const [inviting, setInviting] = useState(false);

  const term = search.trim().toLowerCase();
  const filteredUsers = useMemo(
    () =>
      (users ?? []).filter(
        (u) =>
          !term || u.email?.toLowerCase().includes(term) || u.name?.toLowerCase().includes(term),
      ),
    [users, term],
  );
  const filteredInvites = (invites ?? []).filter(
    (i) => !term || i.email.includes(term) || i.name?.toLowerCase().includes(term),
  );

  if (!tenantId) {
    return <DelegatedUsersView />;
  }

  return (
    <div className="grid gap-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <SectionTitle>Usuários</SectionTitle>
        <Button type="button" onClick={() => setInviting(true)}>
          <UserPlus className="mr-1.5 h-4 w-4" /> Convidar usuário
        </Button>
      </div>

      <HudPanel className="grid gap-4 p-4">
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-gk-muted" />
          <Input
            aria-label="Buscar usuário"
            placeholder="Buscar por nome ou e-mail"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-9"
          />
        </div>

        {users === undefined ? (
          <p className="text-sm text-gk-muted">Carregando…</p>
        ) : filteredUsers.length === 0 && filteredInvites.length === 0 ? (
          <p className="text-sm text-gk-muted">Ninguém encontrado.</p>
        ) : (
          <ul className="grid divide-y divide-white/5">
            {filteredInvites.map((i) => (
              <li key={i.inviteId}>
                <button
                  type="button"
                  onClick={() => setSelected({ kind: "invite", inviteId: i.inviteId })}
                  className="flex w-full flex-wrap items-center justify-between gap-2 px-2 py-3 text-left hover:bg-white/5"
                >
                  <span className="grid">
                    <span className="text-gk-fg-strong">{i.name ?? i.email}</span>
                    {i.name ? <span className="text-xs text-gk-muted">{i.email}</span> : null}
                  </span>
                  <span className="flex items-center gap-2 text-xs">
                    <span className="rounded border border-sky-400/40 px-2 py-0.5 text-sky-300">
                      Convidado
                    </span>
                    <span className="text-gk-muted">
                      {i.apps} {i.apps === 1 ? "app configurado" : "apps configurados"}
                    </span>
                  </span>
                </button>
              </li>
            ))}
            {filteredUsers.map((u) => (
              <li key={u.userId}>
                <button
                  type="button"
                  onClick={() => setSelected({ kind: "user", userId: u.userId })}
                  className="flex w-full flex-wrap items-center justify-between gap-2 px-2 py-3 text-left hover:bg-white/5"
                >
                  <span className="grid">
                    <span className="text-gk-fg-strong">{u.name ?? u.email}</span>
                    {u.name ? <span className="text-xs text-gk-muted">{u.email}</span> : null}
                  </span>
                  <span className="flex items-center gap-2 text-xs">
                    {u.role === "admin" ? (
                      <span className="rounded border border-gk-accent/50 px-2 py-0.5 text-gk-accent">
                        Admin do tenant
                      </span>
                    ) : null}
                    {u.pending > 0 ? (
                      <span className="rounded border border-amber-400/50 px-2 py-0.5 text-amber-300">
                        Pediu acesso
                      </span>
                    ) : null}
                    <span className="text-gk-muted">
                      {u.apps} {u.apps === 1 ? "app" : "apps"}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </HudPanel>

      <Dialog open={selected !== null} onOpenChange={(open) => !open && setSelected(null)}>
        <SheetContent aria-describedby={undefined}>
          {selected?.kind === "user" ? (
            <UserPanel
              tenantId={tenantId}
              userId={selected.userId}
              role={users?.find((u) => u.userId === selected.userId)?.role ?? null}
            />
          ) : selected?.kind === "invite" ? (
            <InvitePanel
              inviteId={selected.inviteId}
              onRevoked={() => {
                setSelected(null);
                notify("Convite cancelado", "O link deixou de valer.");
              }}
            />
          ) : null}
        </SheetContent>
      </Dialog>

      <InviteDialog
        tenantId={tenantId}
        open={inviting}
        onClose={() => setInviting(false)}
        onInvited={(inviteId) => setSelected({ kind: "invite", inviteId })}
      />
    </div>
  );
}

function UserPanel({
  tenantId,
  userId,
  role,
}: {
  tenantId: Id<"tenants">;
  userId: Id<"users">;
  role: "admin" | "member" | null;
}) {
  const { notify } = useAdminContext();
  const view = useQuery(api.admin.users.overview, { tenantId, userId });
  const setAccess = useMutation(api.admin.users.setAppAccess);
  const suspend = useMutation(api.admin.users.suspend);
  const reactivate = useMutation(api.admin.users.reactivate);
  const reject = useMutation(api.admin.access.reject);
  const setTenantRole = useMutation(api.admin.users.setTenantRole);
  const sendReset = useAction(api.admin.users.sendPasswordReset);
  const unlockMfa = useMutation(api.admin.users.unlockMfa);
  const [unlocking, setUnlocking] = useState(false);
  const [resetState, setResetState] = useState<"idle" | "sending" | "sent">("idle");
  const [savingRole, setSavingRole] = useState(false);

  if (!view) return <p className="text-sm text-gk-muted">Carregando…</p>;

  const isTenantAdmin = role === "admin";

  return (
    <div className="grid gap-4">
      <DialogHeader className="pr-8">
        <DialogTitle>{view.user.name ?? view.user.email}</DialogTitle>
        {view.user.name ? <p className="text-sm text-gk-muted">{view.user.email}</p> : null}
      </DialogHeader>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          disabled={resetState !== "idle"}
          onClick={async () => {
            setResetState("sending");
            try {
              await sendReset({ tenantId, userId });
              setResetState("sent");
              notify("E-mail enviado", "A pessoa recebe o link para criar uma senha nova.");
            } catch (err) {
              setResetState("idle");
              notify("Não foi possível enviar", formatError(err));
            }
          }}
        >
          <Mail className="mr-1.5 h-4 w-4" />
          {resetState === "sent" ? "Link de senha enviado" : "Enviar link de nova senha"}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={savingRole}
          onClick={async () => {
            setSavingRole(true);
            try {
              const nextRole = isTenantAdmin ? "member" : "admin";
              await setTenantRole({ tenantId, userId, role: nextRole });
              notify(
                nextRole === "admin"
                  ? "Promovido a Admin do tenant"
                  : "Removido de Admin do tenant",
              );
            } catch (err) {
              notify("Não foi possível alterar papel", formatError(err));
            } finally {
              setSavingRole(false);
            }
          }}
        >
          <Shield className="mr-1.5 h-4 w-4" />
          {isTenantAdmin ? "Remover Admin do tenant" : "Tornar Admin do tenant"}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={unlocking}
          onClick={async () => {
            setUnlocking(true);
            try {
              const { unlocked } = await unlockMfa({ tenantId, userId });
              notify(
                unlocked ? "MFA desbloqueado" : "Nada a desbloquear",
                unlocked
                  ? "A pessoa já pode digitar o código do autenticador de novo."
                  : "A verificação em duas etapas desta pessoa não está bloqueada.",
              );
            } catch (err) {
              notify("Não foi possível desbloquear", formatError(err));
            } finally {
              setUnlocking(false);
            }
          }}
        >
          <LockOpen className="mr-1.5 h-4 w-4" />
          Desbloquear MFA
        </Button>
      </div>
      {view.apps.length === 0 ? (
        <p className="text-sm text-gk-muted">Este tenant ainda não tem apps.</p>
      ) : (
        view.apps.map((app) => (
          <UserAppAccessCard
            key={app.client._id}
            tenantId={tenantId}
            app={app}
            onSave={(grants: GrantInput[]) =>
              setAccess({ clientId: app.client._id, userId, grants })
            }
            onSuspend={() => suspend({ clientId: app.client._id, userId })}
            onReactivate={() => reactivate({ clientId: app.client._id, userId })}
            onReject={
              app.access?.status === "pending"
                ? () => reject({ accessId: app.access!._id })
                : undefined
            }
          />
        ))
      )}
    </div>
  );
}

function InvitePanel({
  inviteId,
  onRevoked,
}: {
  inviteId: Id<"tenantInvites">;
  onRevoked: () => void;
}) {
  const view = useQuery(api.admin.users.inviteOverview, { inviteId });
  const setAccess = useMutation(api.admin.users.setInviteAppAccess);
  const revoke = useMutation(api.admin.users.revokeInvite);
  const [confirming, setConfirming] = useState(false);

  if (!view) return <p className="text-sm text-gk-muted">Carregando…</p>;

  return (
    <div className="grid gap-4">
      <DialogHeader className="pr-8">
        <DialogTitle>{view.invite.name ?? view.invite.email}</DialogTitle>
        <p className="text-sm text-gk-muted">
          Convidado · {view.invite.email} · vale até {formatTimestamp(view.invite.expiresAt)}
        </p>
        <p className="text-xs text-gk-muted">
          O que você configurar aqui é liberado assim que a pessoa aceitar o convite.
        </p>
      </DialogHeader>
      {view.apps.map((app) => (
        <UserAppAccessCard
          key={app.client._id}
          tenantId={view.invite.tenantId}
          app={app}
          onSave={(grants: GrantInput[]) =>
            setAccess({ inviteId, clientId: app.client._id, grants })
          }
        />
      ))}
      <div className="flex justify-end">
        <Button
          type="button"
          variant="ghost"
          className="text-red-300"
          onClick={async () => {
            if (!confirming) return setConfirming(true);
            await revoke({ inviteId });
            onRevoked();
          }}
        >
          {confirming ? "Confirmar: cancelar convite" : "Cancelar convite"}
        </Button>
      </div>
    </div>
  );
}

function InviteDialog({
  tenantId,
  open,
  onClose,
  onInvited,
}: {
  tenantId: Id<"tenants">;
  open: boolean;
  onClose: () => void;
  onInvited: (inviteId: Id<"tenantInvites">) => void;
}) {
  const { notify } = useAdminContext();
  const invite = useAction(api.admin.users.invite);
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [link, setLink] = useState<string | null>(null);

  function close() {
    setEmail("");
    setName("");
    setError(null);
    setLink(null);
    onClose();
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await invite({ tenantId, email, name: name.trim() || undefined });
      notify(
        "Convite criado",
        res.emailSent ? "E-mail enviado. Configure os acessos dela." : "Copie o link abaixo.",
      );
      if (res.emailSent) {
        close();
        onInvited(res.inviteId);
      } else {
        setLink(res.link);
      }
    } catch (err) {
      setError(formatError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && close()}>
      <DialogContent aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>Convidar usuário</DialogTitle>
        </DialogHeader>
        {link ? (
          <div className="grid gap-3">
            <p className="text-sm">O e-mail não saiu. Mande este link para a pessoa:</p>
            <code className="break-all rounded bg-black/30 p-2 text-xs">{link}</code>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => void navigator.clipboard.writeText(link)}
              >
                Copiar link
              </Button>
              <Button type="button" onClick={close}>
                Fechar
              </Button>
            </DialogFooter>
          </div>
        ) : (
          <form onSubmit={submit} className="grid gap-4">
            <div className="grid gap-1.5">
              <Label htmlFor="invite-email">E-mail</Label>
              <Input
                id="invite-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="invite-name">Nome (opcional)</Label>
              <Input id="invite-name" value={name} onChange={(e) => setName(e.target.value)} />
            </div>
            <p className="text-xs text-gk-muted">
              Depois de convidar, o painel abre para você configurar o acesso em cada app. Tudo é
              liberado quando a pessoa aceitar.
            </p>
            {error ? <p className="text-xs text-red-300">{error}</p> : null}
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={close}>
                Cancelar
              </Button>
              <Button type="submit" disabled={busy}>
                Convidar
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
