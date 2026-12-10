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
import { useAction, useMutation, useQuery } from "convex/react";
import { Copy, MailPlus, Trash2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { api, type Id } from "../../lib/convexApi";
import { useAdminContext } from "./AdminContext";
import { ClientSelector, useTenantClients } from "./ClientSelector";
import { GrantFormFields, type GrantDraft } from "./GrantFormFields";
import { formatError, formatTimestamp } from "./adminUtils";

const EMPTY_GRANT: GrantDraft = { profile: "", scopes: [], modifiers: [], dimensions: [] };

export function InvitesSection() {
  const { selectedTenantId, notify } = useAdminContext();
  const { clients, selectedClientId, setSelectedClientId } = useTenantClients();

  const invitesPage = useQuery(
    api.admin.invites.listPendingByClient,
    selectedClientId
      ? { clientId: selectedClientId, paginationOpts: { numItems: 25, cursor: null } }
      : "skip",
  );
  const schema = useQuery(
    api.admin.accessSchema.get,
    selectedClientId ? { clientId: selectedClientId } : "skip",
  );

  const sendInvite = useAction(api.admin.invites.send);
  const revokeInvite = useMutation(api.admin.invites.revoke);

  const [dialogOpen, setDialogOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [draft, setDraft] = useState<GrantDraft>(EMPTY_GRANT);
  const [createdLink, setCreatedLink] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function handleCreateInvite(e: FormEvent) {
    e.preventDefault();
    if (!selectedClientId) return;
    setSaving(true);
    setError(null);
    try {
      const res = await sendInvite({
        clientId: selectedClientId,
        email: email.trim(),
        profile: draft.profile,
        scopes: draft.scopes,
        modifiers: draft.modifiers,
        dimensions: draft.dimensions.map((d) => ({
          dimension: d.dimension,
          entityId: d.entityId as Id<"entities">,
        })),
      });
      const origin = typeof window !== "undefined" ? window.location.origin : "";
      setCreatedLink(`${origin}/login?invite=${res.token}`);
      setDialogOpen(false);
      setEmail("");
      setDraft(EMPTY_GRANT);
      notify("Convite criado", res.emailSent ? "E-mail enviado." : "Copie o link abaixo.");
    } catch (err) {
      setError(formatError(err));
    } finally {
      setSaving(false);
    }
  }

  async function handleRevoke(inviteId: Id<"invites">) {
    try {
      await revokeInvite({ inviteId });
      notify("Convite revogado");
    } catch (err) {
      notify("Erro ao revogar convite", formatError(err));
    }
  }

  return (
    <div className="grid gap-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <SectionTitle>Convites</SectionTitle>
        <Button
          size="sm"
          disabled={!selectedClientId || !schema}
          onClick={() => {
            setError(null);
            setDialogOpen(true);
          }}
        >
          <MailPlus className="mr-1.5 h-4 w-4" />
          Criar convite
        </Button>
      </div>

      <ClientSelector
        clients={clients}
        selectedClientId={selectedClientId}
        onSelect={setSelectedClientId}
      />

      {createdLink ? (
        <HudPanel className="grid gap-2 border-gk-accent/40 p-4">
          <p className="text-xs font-semibold text-gk-fg-strong">Link de convite gerado:</p>
          <div className="flex items-center gap-2">
            <code className="flex-1 break-all font-mono text-xs text-gk-accent-lime">
              {createdLink}
            </code>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                void navigator.clipboard?.writeText(createdLink);
                notify("Link copiado");
              }}
            >
              <Copy className="mr-1.5 h-3.5 w-3.5" />
              Copiar link
            </Button>
          </div>
        </HudPanel>
      ) : null}

      {selectedClientId && invitesPage ? (
        invitesPage.page.length === 0 ? (
          <HudPanel className="p-6 text-sm text-gk-muted">
            Nenhum convite pendente para este client.
          </HudPanel>
        ) : (
          <div className="grid gap-3">
            {invitesPage.page.map((inv) => (
              <HudPanel
                key={inv._id}
                className="flex flex-wrap items-center justify-between gap-4 p-4"
              >
                <div className="grid gap-1">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-gk-fg-strong">{inv.email}</span>
                    <span className="rounded border border-white/15 px-2 py-0.5 font-mono text-xs text-gk-accent-2">
                      {inv.profile}
                    </span>
                  </div>
                  <p className="font-mono text-xs text-gk-muted">
                    Expira em: {formatTimestamp(inv.expiresAt)}
                  </p>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={`Revogar convite ${inv.email}`}
                  onClick={() => void handleRevoke(inv._id)}
                >
                  <Trash2 className="mr-1 h-3.5 w-3.5 text-red-400" />
                  Revogar
                </Button>
              </HudPanel>
            ))}
          </div>
        )
      ) : null}

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Novo convite</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleCreateInvite} className="grid gap-4">
            <div className="grid gap-1.5">
              <Label htmlFor="invite-email">E-mail</Label>
              <Input
                id="invite-email"
                type="email"
                required
                placeholder="pessoa@mmlo.app"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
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
                {saving ? "Enviando..." : "Criar convite"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
