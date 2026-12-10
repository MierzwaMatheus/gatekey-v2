import { Button, HudPanel, Input, SectionTitle } from "@gatekey/ui";
import { useMutation, useQuery } from "convex/react";
import { Plus, Save, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "../../lib/convexApi";
import { useAdminContext } from "./AdminContext";
import { ClientSelector, useTenantClients } from "./ClientSelector";
import { formatError } from "./adminUtils";

type ProfileDraft = { key: string; name: string; description: string; dimensions: string[] };
type KeyedDraft = { key: string; description: string };
type DimensionDraft = { key: string; name: string; entityType: string; dependsOn: string };

export function AccessSchemaSection() {
  const { selectedTenantId, notify } = useAdminContext();
  const { clients, selectedClientId, setSelectedClientId } = useTenantClients();

  const schema = useQuery(
    api.admin.accessSchema.get,
    selectedClientId ? { clientId: selectedClientId } : "skip",
  );
  const entityTypes = useQuery(
    api.admin.entities.listTypes,
    selectedTenantId ? { tenantId: selectedTenantId } : "skip",
  );
  const saveSchema = useMutation(api.admin.accessSchema.set);

  const [profiles, setProfiles] = useState<ProfileDraft[]>([]);
  const [scopes, setScopes] = useState<KeyedDraft[]>([]);
  const [modifiers, setModifiers] = useState<KeyedDraft[]>([]);
  const [dimensions, setDimensions] = useState<DimensionDraft[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (schema) {
      setProfiles(
        schema.profiles.map((p) => ({
          key: p.key,
          name: p.name ?? "",
          description: p.description ?? "",
          dimensions: p.dimensions,
        })),
      );
      setScopes(
        schema.scopes.map((s) => ({ key: s.key, description: s.description ?? "" })),
      );
      setModifiers(
        schema.modifiers.map((m) => ({ key: m.key, description: m.description ?? "" })),
      );
      setDimensions(
        schema.dimensions.map((d) => ({
          key: d.key,
          name: d.name ?? "",
          entityType: d.entityType,
          dependsOn: d.dependsOn ?? "",
        })),
      );
    } else {
      setProfiles([]);
      setScopes([]);
      setModifiers([]);
      setDimensions([]);
    }
    setError(null);
  }, [schema, selectedClientId]);

  async function handleSave() {
    if (!selectedClientId) return;
    setSaving(true);
    setError(null);
    try {
      const version = await saveSchema({
        clientId: selectedClientId,
        profiles: profiles.map((p) => ({
          key: p.key.trim(),
          ...(p.name.trim() ? { name: p.name.trim() } : {}),
          ...(p.description.trim() ? { description: p.description.trim() } : {}),
          dimensions: p.dimensions,
        })),
        scopes: scopes.map((s) => ({
          key: s.key.trim(),
          ...(s.description.trim() ? { description: s.description.trim() } : {}),
        })),
        modifiers: modifiers.map((m) => ({
          key: m.key.trim(),
          ...(m.description.trim() ? { description: m.description.trim() } : {}),
        })),
        dimensions: dimensions.map((d) => ({
          key: d.key.trim(),
          ...(d.name.trim() ? { name: d.name.trim() } : {}),
          entityType: d.entityType,
          ...(d.dependsOn ? { dependsOn: d.dependsOn } : {}),
        })),
      });
      notify("Access schema salvo", `Versão ${version}`);
    } catch (err) {
      setError(formatError(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="grid gap-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <SectionTitle>Access Schema</SectionTitle>
        {selectedClientId ? (
          <div className="flex items-center gap-3">
            {schema ? (
              <span className="font-mono text-xs text-gk-muted">v{schema.version}</span>
            ) : null}
            <Button size="sm" onClick={() => void handleSave()} disabled={saving}>
              <Save className="mr-1.5 h-4 w-4" />
              {saving ? "Salvando..." : "Salvar schema"}
            </Button>
          </div>
        ) : null}
      </div>

      <ClientSelector
        clients={clients}
        selectedClientId={selectedClientId}
        onSelect={setSelectedClientId}
      />

      {error ? (
        <p role="alert" className="rounded border border-red-500/40 bg-red-500/10 p-3 text-xs text-red-300">
          {error}
        </p>
      ) : null}

      {selectedClientId ? (
        <div className="grid gap-6">
          {/* Dimensões */}
          <HudPanel className="grid gap-4 p-4">
            <div className="flex items-center justify-between">
              <h2 className="font-semibold text-gk-fg-strong">Dimensões</h2>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() =>
                  setDimensions([
                    ...dimensions,
                    {
                      key: "",
                      name: "",
                      entityType: entityTypes?.[0]?.key ?? "",
                      dependsOn: "",
                    },
                  ])
                }
              >
                <Plus className="mr-1 h-3.5 w-3.5" />
                Dimensão
              </Button>
            </div>
            {dimensions.map((dim, idx) => (
              <div key={idx} className="grid gap-2 rounded border border-white/10 p-3 sm:grid-cols-5">
                <Input
                  placeholder="key (ex: loja)"
                  value={dim.key}
                  onChange={(e) => {
                    const next = [...dimensions];
                    next[idx] = { ...dim, key: e.target.value };
                    setDimensions(next);
                  }}
                />
                <Input
                  placeholder="Nome"
                  value={dim.name}
                  onChange={(e) => {
                    const next = [...dimensions];
                    next[idx] = { ...dim, name: e.target.value };
                    setDimensions(next);
                  }}
                />
                <select
                  aria-label="Tipo de entidade"
                  value={dim.entityType}
                  onChange={(e) => {
                    const next = [...dimensions];
                    next[idx] = { ...dim, entityType: e.target.value };
                    setDimensions(next);
                  }}
                  className="h-10 rounded-md border border-white/15 bg-gk-surface px-2 text-sm text-gk-fg-strong"
                >
                  <option value="">Tipo de entidade...</option>
                  {(entityTypes ?? []).map((et) => (
                    <option key={et._id} value={et.key}>
                      {et.name} ({et.key})
                    </option>
                  ))}
                </select>
                <select
                  aria-label="Depende de"
                  value={dim.dependsOn}
                  onChange={(e) => {
                    const next = [...dimensions];
                    next[idx] = { ...dim, dependsOn: e.target.value };
                    setDimensions(next);
                  }}
                  className="h-10 rounded-md border border-white/15 bg-gk-surface px-2 text-sm text-gk-fg-strong"
                >
                  <option value="">Sem dependência</option>
                  {dimensions
                    .filter((_, j) => j !== idx && dimensions[j]?.key)
                    .map((other) => (
                      <option key={other.key} value={other.key}>
                        depende de: {other.key}
                      </option>
                    ))}
                </select>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setDimensions(dimensions.filter((_, j) => j !== idx))}
                >
                  <Trash2 className="h-4 w-4 text-red-400" />
                </Button>
              </div>
            ))}
          </HudPanel>

          {/* Perfis */}
          <HudPanel className="grid gap-4 p-4">
            <div className="flex items-center justify-between">
              <h2 className="font-semibold text-gk-fg-strong">Perfis</h2>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() =>
                  setProfiles([
                    ...profiles,
                    { key: "", name: "", description: "", dimensions: [] },
                  ])
                }
              >
                <Plus className="mr-1 h-3.5 w-3.5" />
                Perfil
              </Button>
            </div>
            {profiles.map((prof, idx) => (
              <div key={idx} className="grid gap-3 rounded border border-white/10 p-3">
                <div className="grid gap-2 sm:grid-cols-4">
                  <Input
                    placeholder="key (ex: admin)"
                    value={prof.key}
                    onChange={(e) => {
                      const next = [...profiles];
                      next[idx] = { ...prof, key: e.target.value };
                      setProfiles(next);
                    }}
                  />
                  <Input
                    placeholder="Nome"
                    value={prof.name}
                    onChange={(e) => {
                      const next = [...profiles];
                      next[idx] = { ...prof, name: e.target.value };
                      setProfiles(next);
                    }}
                  />
                  <Input
                    placeholder="Descrição"
                    value={prof.description}
                    onChange={(e) => {
                      const next = [...profiles];
                      next[idx] = { ...prof, description: e.target.value };
                      setProfiles(next);
                    }}
                  />
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[11px] text-gk-muted">
                      {prof.dimensions.length === 0 ? "exclusivo" : `${prof.dimensions.length} dim`}
                    </span>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => setProfiles(profiles.filter((_, j) => j !== idx))}
                    >
                      <Trash2 className="h-4 w-4 text-red-400" />
                    </Button>
                  </div>
                </div>
                {dimensions.length > 0 ? (
                  <div className="flex flex-wrap gap-2">
                    {dimensions
                      .filter((d) => d.key.trim())
                      .map((d) => (
                        <label
                          key={d.key}
                          className="flex cursor-pointer items-center gap-1.5 rounded border border-white/10 px-2 py-1 text-xs"
                        >
                          <input
                            type="checkbox"
                            checked={prof.dimensions.includes(d.key)}
                            onChange={() => {
                              const nextDims = prof.dimensions.includes(d.key)
                                ? prof.dimensions.filter((x) => x !== d.key)
                                : [...prof.dimensions, d.key];
                              const next = [...profiles];
                              next[idx] = { ...prof, dimensions: nextDims };
                              setProfiles(next);
                            }}
                          />
                          <span className="font-mono">{d.key}</span>
                        </label>
                      ))}
                  </div>
                ) : null}
              </div>
            ))}
          </HudPanel>

          {/* Escopos e Modificadores */}
          <div className="grid gap-4 md:grid-cols-2">
            <HudPanel className="grid gap-3 p-4">
              <div className="flex items-center justify-between">
                <h2 className="font-semibold text-gk-fg-strong">Escopos</h2>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setScopes([...scopes, { key: "", description: "" }])}
                >
                  <Plus className="mr-1 h-3.5 w-3.5" />
                  Escopo
                </Button>
              </div>
              {scopes.map((s, idx) => (
                <div key={idx} className="flex gap-2">
                  <Input
                    placeholder="key (ex: read)"
                    value={s.key}
                    onChange={(e) => {
                      const next = [...scopes];
                      next[idx] = { ...s, key: e.target.value };
                      setScopes(next);
                    }}
                  />
                  <Input
                    placeholder="Descrição"
                    value={s.description}
                    onChange={(e) => {
                      const next = [...scopes];
                      next[idx] = { ...s, description: e.target.value };
                      setScopes(next);
                    }}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setScopes(scopes.filter((_, j) => j !== idx))}
                  >
                    <Trash2 className="h-4 w-4 text-red-400" />
                  </Button>
                </div>
              ))}
            </HudPanel>

            <HudPanel className="grid gap-3 p-4">
              <div className="flex items-center justify-between">
                <h2 className="font-semibold text-gk-fg-strong">Modificadores</h2>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setModifiers([...modifiers, { key: "", description: "" }])}
                >
                  <Plus className="mr-1 h-3.5 w-3.5" />
                  Modificador
                </Button>
              </div>
              {modifiers.map((m, idx) => (
                <div key={idx} className="flex gap-2">
                  <Input
                    placeholder="key (ex: export)"
                    value={m.key}
                    onChange={(e) => {
                      const next = [...modifiers];
                      next[idx] = { ...m, key: e.target.value };
                      setModifiers(next);
                    }}
                  />
                  <Input
                    placeholder="Descrição"
                    value={m.description}
                    onChange={(e) => {
                      const next = [...modifiers];
                      next[idx] = { ...m, description: e.target.value };
                      setModifiers(next);
                    }}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setModifiers(modifiers.filter((_, j) => j !== idx))}
                  >
                    <Trash2 className="h-4 w-4 text-red-400" />
                  </Button>
                </div>
              ))}
            </HudPanel>
          </div>
        </div>
      ) : null}
    </div>
  );
}
