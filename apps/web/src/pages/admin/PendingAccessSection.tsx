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
import { Check, X } from "lucide-react";
import { useState, type FormEvent } from "react";
import { api, type Id } from "../../lib/convexApi";
import { useAdminContext } from "./AdminContext";
import { ClientSelector, useTenantClients } from "./ClientSelector";
import { GrantFormFields, type GrantDraft } from "./GrantFormFields";
import { formatError, formatTimestamp } from "./adminUtils";

const EMPTY_GRANT: GrantDraft = { profile: "", scopes: [], modifiers: [], dimensions: [] };

export function PendingAccessSection() {
  const { selectedTenantId, notify } = useAdminContext();
  const { clients, selectedClientId, setSelectedClientId } = useTenantClients();

  const pendingPage = useQuery(
    api.admin.access.listPendingByClient,
    selectedClientId
      ? { clientId: selectedClientId, paginationOpts: { numItems: 25, cursor: null } }
      : "skip",
  );
  const schema = useQuery(
    api.admin.accessSchema.get,
    selectedClientId ? { clientId: selectedClientId } : "skip",
  );

  const approveMutation = useMutation(api.admin.access.approve);
  const rejectMutation = useMutation(api.admin.access.reject);

  const [approvingId, setApprovingId] = useState<Id<"clientAccess"> | null>(null);
  const [rejectingId, setRejectingId] = useState<Id<"clientAccess"> | null>(null);
  const [draft, setDraft] = useState<GrantDraft>(EMPTY_GRANT);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function handleApprove(e: FormEvent) {
    e.preventDefault();
    if (!approvingId) return;
    setSaving(true);
    setError(null);
    try {
      await approveMutation({
        accessId: approvingId,
        profile: draft.profile,
        scopes: draft.scopes,
        modifiers: draft.modifiers,
        dimensions: draft.dimensions.map((d) => ({
          dimension: d.dimension,
          entityId: d.entityId as Id<"entities">,
        })),
      });
      setApprovingId(null);
      setDraft(EMPTY_GRANT);
      notify("Acesso aprovado");
    } catch (err) {
      setError(formatError(err));
    } finally {
      setSaving(false);
    }
  }

  async function handleReject(e: FormEvent) {
    e.preventDefault();
    if (!rejectingId) return;
    setSaving(true);
    setError(null);
    try {
      await rejectMutation({
        accessId: rejectingId,
        ...(reason.trim() ? { reason: reason.trim() } : {}),
      });
      setRejectingId(null);
      setReason("");
      notify("Acesso recusado");
    } catch (err) {
      setError(formatError(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="grid gap-6">
      <SectionTitle>Acessos Pendentes</SectionTitle>

      <ClientSelector
        clients={clients}
        selectedClientId={selectedClientId}
        onSelect={setSelectedClientId}
      />

      {selectedClientId && pendingPage ? (
        pendingPage.page.length === 0 ? (
          <HudPanel className="p-6 text-sm text-gk-muted">
            Nenhuma solicitação pendente para este client.
          </HudPanel>
        ) : (
          <div className="grid gap-3">
            {pendingPage.page.map((row) => (
              <HudPanel
                key={row._id}
                className="flex flex-wrap items-center justify-between gap-4 p-4"
              >
                <div className="grid gap-1">
                  <span className="font-semibold text-gk-fg-strong">
                    {row.user.email ?? row.userId}
                  </span>
                  <p className="font-mono text-xs text-gk-muted">
                    Solicitado em: {formatTimestamp(row.requestedAt)}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    disabled={!schema}
                    onClick={() => {
                      setError(null);
                      setDraft(EMPTY_GRANT);
                      setApprovingId(row._id);
                    }}
                  >
                    <Check className="mr-1 h-3.5 w-3.5" />
                    Aprovar
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setError(null);
                      setReason("");
                      setRejectingId(row._id);
                    }}
                  >
                    <X className="mr-1 h-3.5 w-3.5" />
                    Recusar
                  </Button>
                </div>
              </HudPanel>
            ))}
          </div>
        )
      ) : null}

      <Dialog open={approvingId !== null} onOpenChange={(o) => !o && setApprovingId(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Aprovar solicitação</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleApprove} className="grid gap-4">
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
              <Button type="button" variant="ghost" onClick={() => setApprovingId(null)}>
                Cancelar
              </Button>
              <Button type="submit" disabled={saving}>
                {saving ? "Aprovando..." : "Confirmar aprovação"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={rejectingId !== null} onOpenChange={(o) => !o && setRejectingId(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Recusar solicitação</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleReject} className="grid gap-4">
            <div className="grid gap-1.5">
              <Label htmlFor="reject-reason">Motivo (opcional)</Label>
              <Input
                id="reject-reason"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </div>
            {error ? <p className="text-xs text-red-400">{error}</p> : null}
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setRejectingId(null)}>
                Cancelar
              </Button>
              <Button type="submit" disabled={saving}>
                {saving ? "Recusando..." : "Confirmar recusa"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
