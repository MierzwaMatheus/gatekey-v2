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
import type { FunctionReturnType } from "convex/server";
import { Search, UserPlus } from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";
import { api, type Id } from "../../lib/convexApi";
import { useAdminContext } from "./AdminContext";
import {
  UserAppAccessCard,
  type AppCardData,
  type GrantInput,
  type ScopedEntity,
} from "./UserAppAccessCard";
import { dimensionCandidates } from "./accessSchemaBuilder";
import { formatError, formatTimestamp } from "./adminUtils";
import { useAllPages } from "./useAllPages";

type ManagedApp = FunctionReturnType<typeof api.admin.delegated.myManagedApps>[number];

type UsersPage = FunctionReturnType<typeof api.admin.delegated.listUsersPage>;
type InvitesPage = FunctionReturnType<typeof api.admin.delegated.listInvitesPage>;

const byEmail = (a: { email: string | null }, b: { email: string | null }) =>
  (a.email ?? "").localeCompare(b.email ?? "");

type Selected =
  { kind: "user"; userId: Id<"users"> } | { kind: "invite"; inviteId: Id<"tenantInvites"> } | null;

function filterSchemaForManager(app: ManagedApp): ManagedApp["schema"] {
  if (app.scopeKind === "full") return app.schema;
  const managerProfiles = app.managerGrants
    .map((m) => app.schema.profiles.find((p) => p.key === m.profile))
    .filter((p): p is NonNullable<typeof p> => p !== undefined);
  return {
    ...app.schema,
    profiles: app.schema.profiles.filter((target) =>
      managerProfiles.some((mp) => mp.dimensions.every((dk) => target.dimensions.includes(dk))),
    ),
  };
}

/**
 * Tela de usuários para quem tem `managesUsers` em um ou mais apps sem ser admin do tenant:
 * lista apenas usuários/convites e entidades dentro do escopo do gestor.
 */
export function DelegatedUsersView() {
  const { notify } = useAdminContext();
  const managedApps = useQuery(api.admin.delegated.myManagedApps, {});
  const [chosenClientId, setChosenClientId] = useState<Id<"clients"> | null>(null);
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<Selected>(null);
  const [inviting, setInviting] = useState(false);

  const activeApp = useMemo(() => {
    if (!managedApps || managedApps.length === 0) return null;
    return managedApps.find((a) => a.client._id === chosenClientId) ?? managedApps[0]!;
  }, [managedApps, chosenClientId]);

  const listArgs = activeApp ? { clientId: activeApp.client._id } : null;
  const userPages = useAllPages<UsersPage>(api.admin.delegated.listUsersPage, listArgs);
  const invitePages = useAllPages<InvitesPage>(api.admin.delegated.listInvitesPage, listArgs);
  const users = userPages.pages.flatMap((p) => p.users).sort(byEmail);
  const invites = invitePages.pages.flatMap((p) => p.invites).sort(byEmail);
  const loading = userPages.loading || invitePages.loading;
  const entities = useQuery(
    api.admin.delegated.listScopedEntities,
    activeApp ? { clientId: activeApp.client._id } : "skip",
  );

  const setUserAccess = useMutation(api.admin.delegated.setUserAccess);
  const setInviteAccess = useMutation(api.admin.delegated.setInviteAccess);

  const term = search.trim().toLowerCase();
  const filteredUsers = users.filter(
    (u) => !term || u.email?.toLowerCase().includes(term) || u.name?.toLowerCase().includes(term),
  );
  const filteredInvites = invites.filter(
    (i) => !term || i.email.includes(term) || i.name?.toLowerCase().includes(term),
  );

  if (managedApps === undefined) {
    return <p className="text-sm text-gk-muted">Carregando…</p>;
  }
  if (!activeApp) {
    return <p className="text-sm text-gk-muted">Você não gerencia usuários de nenhum app.</p>;
  }

  const filteredSchema = filterSchemaForManager(activeApp);
  const scopedEntities: ScopedEntity[] = (entities ?? []).map((e) => ({
    _id: e._id,
    name: e.name,
    type: e.type,
    parentId: e.parentId,
  }));

  const selectedUser =
    selected?.kind === "user" ? (users.find((u) => u.userId === selected.userId) ?? null) : null;
  const selectedInvite =
    selected?.kind === "invite"
      ? (invites.find((i) => i.inviteId === selected.inviteId) ?? null)
      : null;

  return (
    <div className="grid gap-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="grid gap-1">
          <SectionTitle>Usuários — {activeApp.client.name}</SectionTitle>
          {managedApps.length > 1 ? (
            <select
              aria-label="App gerenciado"
              value={activeApp.client._id}
              onChange={(e) => {
                setChosenClientId(e.target.value as Id<"clients">);
                setSelected(null);
              }}
              className="h-9 rounded-md border border-white/15 bg-gk-surface px-3 text-sm text-gk-fg-strong"
            >
              {managedApps.map((a) => (
                <option key={a.client._id} value={a.client._id}>
                  {a.tenantName} — {a.client.name}
                </option>
              ))}
            </select>
          ) : null}
        </div>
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

        {loading ? (
          <p role="status" className="text-sm text-gk-muted">
            {users.length + invites.length === 0 ? "Carregando…" : "Carregando o restante…"}
          </p>
        ) : null}
        {filteredUsers.length === 0 && filteredInvites.length === 0 ? (
          loading ? null : (
            <p className="text-sm text-gk-muted">Ninguém encontrado no seu escopo.</p>
          )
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
                  <span className="rounded border border-sky-400/40 px-2 py-0.5 text-xs text-sky-300">
                    Convidado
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
                  <span className="text-xs text-gk-muted">
                    {u.grants.length} {u.grants.length === 1 ? "acesso" : "acessos"}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </HudPanel>

      <Dialog open={selected !== null} onOpenChange={(open) => !open && setSelected(null)}>
        <SheetContent aria-describedby={undefined}>
          {selectedUser ? (
            <div className="grid gap-4">
              <DialogHeader className="pr-8">
                <DialogTitle>{selectedUser.name ?? selectedUser.email}</DialogTitle>
                {selectedUser.name ? (
                  <p className="text-sm text-gk-muted">{selectedUser.email}</p>
                ) : null}
              </DialogHeader>
              <UserAppAccessCard
                tenantId={activeApp.tenantId}
                scopedEntities={scopedEntities}
                app={
                  {
                    client: activeApp.client,
                    schema: filteredSchema,
                    grants: selectedUser.grants,
                    suspended: selectedUser.suspended,
                  } as AppCardData
                }
                onSave={(grants: GrantInput[]) =>
                  setUserAccess({
                    clientId: activeApp.client._id,
                    userId: selectedUser.userId,
                    grants,
                  })
                }
              />
            </div>
          ) : selectedInvite ? (
            <div className="grid gap-4">
              <DialogHeader className="pr-8">
                <DialogTitle>{selectedInvite.name ?? selectedInvite.email}</DialogTitle>
                <p className="text-xs text-gk-muted">
                  Convite pendente · expira em {formatTimestamp(selectedInvite.expiresAt)}
                </p>
              </DialogHeader>
              <UserAppAccessCard
                tenantId={activeApp.tenantId}
                scopedEntities={scopedEntities}
                app={
                  {
                    client: activeApp.client,
                    schema: filteredSchema,
                    grants: selectedInvite.grants,
                  } as AppCardData
                }
                onSave={(grants: GrantInput[]) =>
                  setInviteAccess({
                    inviteId: selectedInvite.inviteId,
                    clientId: activeApp.client._id,
                    grants,
                  })
                }
              />
            </div>
          ) : null}
        </SheetContent>
      </Dialog>

      <InviteScopedDialog
        app={activeApp}
        schema={filteredSchema}
        entities={scopedEntities}
        open={inviting}
        onClose={() => setInviting(false)}
        onDone={(res) => {
          setInviting(false);
          if (res.kind === "granted") {
            notify("Acesso concedido", "A pessoa já tinha conta e recebeu o acesso.");
            setSelected({ kind: "user", userId: res.userId });
          } else {
            notify(
              res.emailSent ? "Convite enviado" : "Convite criado",
              res.link ? `Link: ${res.link}` : "Acesso pendente adicionado ao convite.",
            );
            setSelected({ kind: "invite", inviteId: res.inviteId });
          }
        }}
      />
    </div>
  );
}

function InviteScopedDialog({
  app,
  schema,
  entities,
  open,
  onClose,
  onDone,
}: {
  app: ManagedApp;
  schema: ManagedApp["schema"];
  entities: ScopedEntity[];
  open: boolean;
  onClose: () => void;
  onDone: (
    res:
      | { kind: "granted"; userId: Id<"users"> }
      | { kind: "invited"; inviteId: Id<"tenantInvites">; link: string | null; emailSent: boolean },
  ) => void;
}) {
  const inviteOrGrant = useAction(api.admin.delegated.inviteOrGrant);
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [profileKey, setProfileKey] = useState(schema.profiles[0]?.key ?? "");
  const [dimValues, setDimValues] = useState<Record<string, string>>({});
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selectedProfile = schema.profiles.find((p) => p.key === profileKey) ?? schema.profiles[0];

  function resolveDimensions(): { dimension: string; entityId: Id<"entities"> }[] {
    if (!selectedProfile) return [];
    const out: { dimension: string; entityId: Id<"entities"> }[] = [];
    for (const dk of selectedProfile.dimensions) {
      const def = schema.dimensions.find((d) => d.key === dk);
      if (!def) continue;
      const candidates = dimensionCandidates({ ...def, within: undefined }, entities);
      const chosen = dimValues[dk] || candidates[0]?._id;
      if (chosen) out.push({ dimension: dk, entityId: chosen as Id<"entities"> });
    }
    return out;
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!selectedProfile) return;
    setSending(true);
    setError(null);
    try {
      const res = await inviteOrGrant({
        clientId: app.client._id,
        email,
        name: name.trim() || undefined,
        grants: [{ profile: selectedProfile.key, dimensions: resolveDimensions() }],
      });
      setEmail("");
      setName("");
      onDone(res);
    } catch (err) {
      setError(formatError(err));
    } finally {
      setSending(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>Convidar para {app.client.name}</DialogTitle>
        </DialogHeader>
        <form onSubmit={(e) => void submit(e)} className="grid gap-4">
          <div className="grid gap-1.5">
            <Label htmlFor="del-invite-email">E-mail</Label>
            <Input
              id="del-invite-email"
              type="email"
              required
              placeholder="pessoa@empresa.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="del-invite-name">Nome (opcional)</Label>
            <Input
              id="del-invite-name"
              placeholder="Como vai aparecer"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="del-invite-profile">Perfil inicial</Label>
            <select
              id="del-invite-profile"
              value={selectedProfile?.key ?? ""}
              onChange={(e) => {
                setProfileKey(e.target.value);
                setDimValues({});
              }}
              className="h-10 rounded-md border border-white/15 bg-gk-surface px-3 text-sm text-gk-fg-strong"
            >
              {schema.profiles.map((p) => (
                <option key={p.key} value={p.key}>
                  {p.name ?? p.key}
                </option>
              ))}
            </select>
          </div>
          {selectedProfile?.dimensions.map((dk) => {
            const def = schema.dimensions.find((d) => d.key === dk);
            if (!def) return null;
            const candidates = dimensionCandidates({ ...def, within: undefined }, entities);
            const currentVal = dimValues[dk] || candidates[0]?._id || "";
            return (
              <div key={dk} className="grid gap-1.5">
                <Label htmlFor={`del-invite-dim-${dk}`}>{def.name ?? dk}</Label>
                <select
                  id={`del-invite-dim-${dk}`}
                  value={currentVal}
                  onChange={(e) => setDimValues((prev) => ({ ...prev, [dk]: e.target.value }))}
                  className="h-10 rounded-md border border-white/15 bg-gk-surface px-3 text-sm text-gk-fg-strong"
                >
                  {candidates.map((ent) => (
                    <option key={ent._id} value={ent._id}>
                      {ent.name}
                    </option>
                  ))}
                </select>
              </div>
            );
          })}
          {error ? <p className="text-xs text-red-300">{error}</p> : null}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancelar
            </Button>
            <Button type="submit" disabled={sending}>
              {sending ? "Enviando…" : "Enviar convite"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
