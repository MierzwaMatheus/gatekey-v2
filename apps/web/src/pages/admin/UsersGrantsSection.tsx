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
} from "@gatekey/ui";
import { useMutation, useQuery } from "convex/react";
import { Plus, Trash2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { api, type Id } from "../../lib/convexApi";
import { useAdminContext } from "./AdminContext";
import { ClientSelector, useTenantClients } from "./ClientSelector";
import { GrantFormFields, type GrantDraft } from "./GrantFormFields";
import { formatError } from "./adminUtils";

const EMPTY_GRANT: GrantDraft = { profile: "", scopes: [], modifiers: [], dimensions: [] };

export function UsersGrantsSection() {
  const { selectedTenantId, notify } = useAdminContext();
  const { clients, selectedClientId, setSelectedClientId } = useTenantClients();

  const [cursor, setCursor] = useState<string | null>(null);
  const usersPage = useQuery(
    api.admin.grants.listUsersByClient,
    selectedClientId
      ? { clientId: selectedClientId, paginationOpts: { numItems: 25, cursor } }
      : "skip",
  );
  const schema = useQuery(
    api.admin.accessSchema.get,
    selectedClientId ? { clientId: selectedClientId } : "skip",
  );

  const grantMutation = useMutation(api.admin.grants.grant);
  const revokeMutation = useMutation(api.admin.grants.revoke);

  const [dialogOpen, setDialogOpen] = useState(false);
  const [userId, setUserId] = useState("");
  const [draft, setDraft] = useState<GrantDraft>(EMPTY_GRANT);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function handleGrant(e: FormEvent) {
    e.preventDefault();
    if (!selectedClientId) return;
    setSaving(true);
    setError(null);
    try {
      await grantMutation({
        clientId: selectedClientId,
        userId: userId.trim() as Id<"users">,
        profile: draft.profile,
        scopes: draft.scopes,
        modifiers: draft.modifiers,
        dimensions: draft.dimensions.map((d) => ({
          dimension: d.dimension,
          entityId: d.entityId as Id<"entities">,
        })),
      });
      setDialogOpen(false);
      setUserId("");
      setDraft(EMPTY_GRANT);
      notify("Grant concedido");
    } catch (err) {
      setError(formatError(err));
    } finally {
      setSaving(false);
    }
  }

  async function handleRevoke(grantId: Id<"grants">) {
    try {
      await revokeMutation({ grantId });
      notify("Grant revogado");
    } catch (err) {
      notify("Erro ao revogar", formatError(err));
    }
  }

  return (
    <div className="grid gap-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <SectionTitle>Usuários &amp; Grants</SectionTitle>
        <Button
          size="sm"
          disabled={!selectedClientId || !schema}
          onClick={() => {
            setError(null);
            setDialogOpen(true);
          }}
        >
          <Plus className="mr-1.5 h-4 w-4" />
          Conceder grant
        </Button>
      </div>

      <ClientSelector
        clients={clients}
        selectedClientId={selectedClientId}
        onSelect={(id) => {
          setSelectedClientId(id);
          setCursor(null);
        }}
      />

      {selectedClientId && usersPage ? (
        usersPage.page.length === 0 ? (
          <HudPanel className="p-6 text-sm text-gk-muted">
            Nenhum usuário com grant neste client.
          </HudPanel>
        ) : (
          <div className="grid gap-3">
            {usersPage.page.map((entry) => (
              <HudPanel key={entry.userId} className="grid gap-3 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-semibold text-gk-fg-strong">
                      {entry.email ?? "Sem e-mail principal"}
                    </span>
                    <code className="ml-2 font-mono text-xs text-gk-muted">{entry.userId}</code>
                  </div>
                </div>
                <div className="grid gap-2">
                  {entry.grants.map((g) => (
                    <div
                      key={g._id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded border border-white/10 bg-black/20 px-3 py-2 text-xs"
                    >
                      <div className="flex flex-wrap items-center gap-2 font-mono">
                        <span className="font-semibold text-gk-accent-2">{g.profile}</span>
                        {g.scopes.length > 0 ? (
                          <span className="text-gk-muted">scopes: {g.scopes.join(", ")}</span>
                        ) : null}
                        {g.modifiers.length > 0 ? (
                          <span className="text-gk-muted">mod: {g.modifiers.join(", ")}</span>
                        ) : null}
                        {g.dimensions.length > 0 ? (
                          <span className="text-gk-muted">
                            dim:{" "}
                            {g.dimensions.map((d) => `${d.dimension}=${d.entityId}`).join(", ")}
                          </span>
                        ) : null}
                      </div>
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={`Revogar grant ${g.profile}`}
                        onClick={() => void handleRevoke(g._id)}
                      >
                        <Trash2 className="h-3.5 w-3.5 text-red-400" />
                      </Button>
                    </div>
                  ))}
                </div>
              </HudPanel>
            ))}
            {!usersPage.isDone ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setCursor(usersPage.continueCursor)}
              >
                Carregar mais
              </Button>
            ) : null}
          </div>
        )
      ) : null}

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Conceder grant</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleGrant} className="grid gap-4">
            <div className="grid gap-1.5">
              <Label htmlFor="grant-user-id">ID do usuário</Label>
              <Input
                id="grant-user-id"
                required
                placeholder="Id<'users'>"
                value={userId}
                onChange={(e) => setUserId(e.target.value)}
              />
            </div>

            {selectedTenantId && schema ? (
              <GrantFormFields
                tenantId={selectedTenantId}
                schema={schema}
                value={draft}
                onChange={setDraft}
              />
            ) : null}

            {error ? <p className="text-xs text-red-400">{error}</p> : null}

            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setDialogOpen(false)}>
                Cancelar
              </Button>
              <Button type="submit" disabled={saving}>
                {saving ? "Concedendo..." : "Conceder"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
