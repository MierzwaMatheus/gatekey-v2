import {
  Button,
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
import { useMutation } from "convex/react";
import { Pencil, Plus } from "lucide-react";
import { useState, type FormEvent } from "react";
import { api, type Doc } from "../../lib/convexApi";
import { useAdminContext } from "./AdminContext";
import { formatError } from "./adminUtils";

type MfaPolicy = "off" | "optional" | "required";

export function TenantsSection() {
  const { isSuperAdmin, tenants, selectedTenantId, setSelectedTenantId, notify } =
    useAdminContext();
  const createTenant = useMutation(api.admin.tenants.create);
  const updateTenant = useMutation(api.admin.tenants.update);

  const [createOpen, setCreateOpen] = useState(false);
  const [editing, setEditing] = useState<Doc<"tenants"> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Create fields
  const [slug, setSlug] = useState("");
  const [name, setName] = useState("");
  const [mfaPolicy, setMfaPolicy] = useState<MfaPolicy>("optional");

  // Edit fields
  const [editName, setEditName] = useState("");
  const [editMfaPolicy, setEditMfaPolicy] = useState<MfaPolicy>("optional");
  const [displayName, setDisplayName] = useState("");
  const [logoUrl, setLogoUrl] = useState("");
  const [primaryColor, setPrimaryColor] = useState("");
  const [senderName, setSenderName] = useState("");
  const [senderEmail, setSenderEmail] = useState("");

  function openEdit(tenant: Doc<"tenants">) {
    setEditing(tenant);
    setEditName(tenant.name);
    setEditMfaPolicy(tenant.mfaPolicy);
    setDisplayName(tenant.branding?.displayName ?? "");
    setLogoUrl(tenant.branding?.logoUrl ?? "");
    setPrimaryColor(tenant.branding?.primaryColor ?? "");
    setSenderName(tenant.branding?.senderName ?? "");
    setSenderEmail(tenant.branding?.senderEmail ?? "");
    setError(null);
  }

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const id = await createTenant({
        slug: slug.trim(),
        name: name.trim(),
        mfaPolicy,
      });
      setSelectedTenantId(id);
      setCreateOpen(false);
      setSlug("");
      setName("");
      notify("Tenant criado", `Slug "${slug.trim()}" pronto.`);
    } catch (err) {
      setError(formatError(err));
    } finally {
      setSaving(false);
    }
  }

  async function handleUpdate(e: FormEvent) {
    e.preventDefault();
    if (!editing) return;
    setSaving(true);
    setError(null);
    try {
      const branding = {
        ...(displayName.trim() ? { displayName: displayName.trim() } : {}),
        ...(logoUrl.trim() ? { logoUrl: logoUrl.trim() } : {}),
        ...(primaryColor.trim() ? { primaryColor: primaryColor.trim() } : {}),
        ...(senderName.trim() ? { senderName: senderName.trim() } : {}),
        ...(senderEmail.trim() ? { senderEmail: senderEmail.trim() } : {}),
      };
      await updateTenant({
        tenantId: editing._id,
        name: editName.trim(),
        mfaPolicy: editMfaPolicy,
        branding,
      });
      setEditing(null);
      notify("Tenant atualizado");
    } catch (err) {
      setError(formatError(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="grid gap-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <SectionTitle>Tenants</SectionTitle>
        {isSuperAdmin ? (
          <Button
            size="sm"
            onClick={() => {
              setError(null);
              setCreateOpen(true);
            }}
          >
            <Plus className="mr-1.5 h-4 w-4" />
            Novo tenant
          </Button>
        ) : null}
      </div>

      {tenants.length === 0 ? (
        <HudPanel className="p-6 text-sm text-gk-muted">
          Nenhum tenant disponível para esta conta.
        </HudPanel>
      ) : (
        <div className="grid gap-3">
          {tenants.map((tenant) => {
            const isSelected = tenant._id === selectedTenantId;
            return (
              <HudPanel
                key={tenant._id}
                className="flex flex-wrap items-center justify-between gap-4 p-4"
              >
                <div className="grid gap-1">
                  <div className="flex items-center gap-2.5">
                    <span className="font-semibold text-gk-fg-strong">{tenant.name}</span>
                    <span className="rounded border border-white/15 bg-white/5 px-2 py-0.5 font-mono text-xs text-gk-muted">
                      /t/{tenant.slug}
                    </span>
                    {isSelected ? (
                      <span className="rounded border border-gk-accent/40 bg-gk-accent/10 px-2 py-0.5 font-mono text-[11px] text-gk-accent">
                        ativo
                      </span>
                    ) : null}
                  </div>
                  <p className="font-mono text-xs text-gk-muted">
                    MFA: {tenant.mfaPolicy}
                    {tenant.branding?.displayName
                      ? ` · Marca: ${tenant.branding.displayName}`
                      : ""}
                    {tenant.branding?.primaryColor
                      ? ` · Cor: ${tenant.branding.primaryColor}`
                      : ""}
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  {!isSelected ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setSelectedTenantId(tenant._id)}
                    >
                      Selecionar
                    </Button>
                  ) : null}
                  <Button variant="outline" size="sm" onClick={() => openEdit(tenant)}>
                    <Pencil className="mr-1.5 h-3.5 w-3.5" />
                    Editar
                  </Button>
                </div>
              </HudPanel>
            );
          })}
        </div>
      )}

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Criar tenant</DialogTitle>
            <DialogDescription>
              O slug define o issuer OIDC (/t/&lt;slug&gt;) e não pode ser alterado depois.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreate} className="grid gap-4">
            <div className="grid gap-1.5">
              <Label htmlFor="new-tenant-slug">Slug</Label>
              <Input
                id="new-tenant-slug"
                required
                placeholder="mmlo"
                value={slug}
                onChange={(e) => setSlug(e.target.value)}
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="new-tenant-name">Nome</Label>
              <Input
                id="new-tenant-name"
                required
                placeholder="MMLO"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="new-tenant-mfa">Política de MFA</Label>
              <select
                id="new-tenant-mfa"
                value={mfaPolicy}
                onChange={(e) => setMfaPolicy(e.target.value as MfaPolicy)}
                className="h-10 rounded-md border border-white/15 bg-gk-surface px-3 text-sm text-gk-fg-strong"
              >
                <option value="off">Desligado (off)</option>
                <option value="optional">Opcional (optional)</option>
                <option value="required">Obrigatório (required)</option>
              </select>
            </div>
            {error ? <p className="text-xs text-red-400">{error}</p> : null}
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setCreateOpen(false)}>
                Cancelar
              </Button>
              <Button type="submit" disabled={saving}>
                {saving ? "Salvando..." : "Criar tenant"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={editing !== null} onOpenChange={(open) => !open && setEditing(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Editar tenant: {editing?.slug}</DialogTitle>
            <DialogDescription>Branding e política de MFA.</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleUpdate} className="grid gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor="edit-tenant-name">Nome</Label>
              <Input
                id="edit-tenant-name"
                required
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="edit-tenant-mfa">Política de MFA</Label>
              <select
                id="edit-tenant-mfa"
                value={editMfaPolicy}
                onChange={(e) => setEditMfaPolicy(e.target.value as MfaPolicy)}
                className="h-10 rounded-md border border-white/15 bg-gk-surface px-3 text-sm text-gk-fg-strong"
              >
                <option value="off">Desligado (off)</option>
                <option value="optional">Opcional (optional)</option>
                <option value="required">Obrigatório (required)</option>
              </select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="grid gap-1.5">
                <Label htmlFor="edit-brand-name">Nome de exibição</Label>
                <Input
                  id="edit-brand-name"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="edit-brand-color">Cor primária (hex)</Label>
                <Input
                  id="edit-brand-color"
                  placeholder="#b670f8"
                  value={primaryColor}
                  onChange={(e) => setPrimaryColor(e.target.value)}
                />
              </div>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="edit-brand-logo">URL do logo</Label>
              <Input
                id="edit-brand-logo"
                placeholder="https://..."
                value={logoUrl}
                onChange={(e) => setLogoUrl(e.target.value)}
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="grid gap-1.5">
                <Label htmlFor="edit-sender-name">Remetente (nome)</Label>
                <Input
                  id="edit-sender-name"
                  value={senderName}
                  onChange={(e) => setSenderName(e.target.value)}
                />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="edit-sender-email">Remetente (e-mail)</Label>
                <Input
                  id="edit-sender-email"
                  value={senderEmail}
                  onChange={(e) => setSenderEmail(e.target.value)}
                />
              </div>
            </div>
            {error ? <p className="text-xs text-red-400">{error}</p> : null}
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setEditing(null)}>
                Cancelar
              </Button>
              <Button type="submit" disabled={saving}>
                {saving ? "Salvando..." : "Salvar"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
