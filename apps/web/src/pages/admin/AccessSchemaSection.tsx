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
  SectionTitle,
} from "@gatekey/ui";
import { useMutation, useQuery } from "convex/react";
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  Code2,
  Copy,
  GripVertical,
  HelpCircle,
  Plus,
  Save,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { useMemo, useState, type DragEvent } from "react";
import { api, type Doc, type Id } from "../../lib/convexApi";
import { AccessSchemaGuideModal } from "./AccessSchemaGuideModal";
import { AccessSchemaPreview } from "./AccessSchemaPreview";
import { useAdminContext } from "./AdminContext";
import { ClientSelector, useTenantClients } from "./ClientSelector";
import { EntityTypesCatalog } from "./EntityTypesCatalog";
import { formatError } from "./adminUtils";
import {
  GUIDE_EXAMPLE_SCHEMA,
  SCHEMA_PRESETS,
  dimensionCandidates,
  fromSchemaDoc,
  profileAcceptsPermission,
  slugifyKey,
  toSchemaPayload,
  togglePermission,
  validateSchemaDraft,
  type ClientSummary,
  type DimensionDraft,
  type PermissionDraft,
  type ProfileDraft,
  type SchemaDraft,
  type SchemaPresetId,
} from "./accessSchemaBuilder";

type DragPayload =
  | { kind: "entityType"; key: string; name: string }
  | { kind: "dimension"; key: string }
  | { kind: "permission"; key: string };

function readDragPayload(e: DragEvent): DragPayload | null {
  try {
    const raw = e.dataTransfer.getData("application/gatekey-block");
    if (!raw) return null;
    return JSON.parse(raw) as DragPayload;
  } catch {
    return null;
  }
}

function InlineErrors({ errors }: { errors?: string[] }) {
  if (!errors || errors.length === 0) return null;
  return (
    <div className="grid gap-1 rounded border border-amber-400/35 bg-amber-500/10 px-2.5 py-2 text-xs text-amber-200">
      {errors.map((msg) => (
        <p key={msg} className="flex items-center gap-1.5">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-300" />
          <span>{msg}</span>
        </p>
      ))}
    </div>
  );
}

/** Entidades acima de alguma candidata da dimensão: são as que podem travar a escolha. */
function lockOptions(dim: DimensionDraft, entities: readonly Doc<"entities">[]) {
  const byId = new Map(entities.map((e) => [e._id as string, e]));
  const out = new Map<string, Doc<"entities">>();
  for (const e of dimensionCandidates({ ...dim, within: undefined }, entities)) {
    let parent = e.parentId ? byId.get(e.parentId) : undefined;
    for (let depth = 0; parent && depth < 32; depth++) {
      out.set(parent._id, parent);
      parent = parent.parentId ? byId.get(parent.parentId) : undefined;
    }
  }
  for (const id of dim.within ?? []) {
    const kept = byId.get(id);
    if (kept) out.set(id, kept);
  }
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
}

function DimensionTypesAndLock({
  idx,
  dim,
  entityTypes,
  entities,
  onChange,
}: {
  idx: number;
  dim: DimensionDraft;
  entityTypes: Doc<"entityTypes">[];
  entities: readonly Doc<"entities">[];
  onChange: (next: DimensionDraft) => void;
}) {
  if (!dim.entityType) return null;
  const extra = dim.extraTypes ?? [];
  const within = dim.within ?? [];
  const others = entityTypes.filter((et) => et.key !== dim.entityType);
  const locks = lockOptions(dim, entities);
  const flip = (xs: string[], k: string) =>
    xs.includes(k) ? xs.filter((x) => x !== k) : [...xs, k];
  const chip =
    "flex cursor-pointer items-center gap-1.5 rounded border border-white/10 bg-white/5 px-2 py-0.5 text-xs text-gk-fg";
  return (
    <div className="grid gap-2 text-xs">
      {others.length > 0 ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-gk-muted">Também aceita:</span>
          {others.map((et) => (
            <label key={et.key} htmlFor={`dim-${idx}-type-${et.key}`} className={chip}>
              <input
                id={`dim-${idx}-type-${et.key}`}
                type="checkbox"
                aria-label={`Também aceita ${et.name}`}
                checked={extra.includes(et.key)}
                onChange={() => onChange({ ...dim, extraTypes: flip(extra, et.key) })}
              />
              {et.name}
            </label>
          ))}
        </div>
      ) : null}
      {locks.length > 0 ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-gk-muted" title="Sem nada marcado, vale tudo.">
            Só dentro de:
          </span>
          {locks.map((e) => (
            <label key={e._id} htmlFor={`dim-${idx}-lock-${e._id}`} className={chip}>
              <input
                id={`dim-${idx}-lock-${e._id}`}
                type="checkbox"
                aria-label={`Travar em ${e.name}`}
                checked={within.includes(e._id)}
                onChange={() => onChange({ ...dim, within: flip(within, e._id) })}
              />
              {e.name}
            </label>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function AccessSchemaEditor({
  tenantId,
  client,
  schema,
  entityTypes,
}: {
  tenantId: Id<"tenants">;
  client: ClientSummary;
  schema: Doc<"accessSchemas"> | null | undefined;
  entityTypes: Doc<"entityTypes">[];
}) {
  const { notify } = useAdminContext();
  const saveSchema = useMutation(api.admin.accessSchema.set);

  const [draft, setDraft] = useState<SchemaDraft>(() => fromSchemaDoc(schema));
  const [editedKeys, setEditedKeys] = useState<Record<string, boolean>>({});
  const [expandedAdvanced, setExpandedAdvanced] = useState<Record<number, boolean>>({});
  const [showPresets, setShowPresets] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [jsonOpen, setJsonOpen] = useState(false);
  const [copiedJson, setCopiedJson] = useState(false);
  const [saving, setSaving] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);

  const validation = useMemo(() => validateSchemaDraft(draft), [draft]);
  const allEntities = useQuery(api.admin.entities.listAll, { tenantId });
  const isEmpty =
    draft.dimensions.length === 0 && draft.profiles.length === 0 && draft.permissions.length === 0;

  const usedEntityTypes = useMemo(
    () => new Set(draft.dimensions.map((d) => d.entityType).filter(Boolean)),
    [draft.dimensions],
  );

  const rawJson = useMemo(() => JSON.stringify(toSchemaPayload(draft), null, 2), [draft]);

  function setDimensions(next: DimensionDraft[]) {
    setDraft((prev) => ({ ...prev, dimensions: next }));
  }

  function setProfiles(next: ProfileDraft[]) {
    setDraft((prev) => ({ ...prev, profiles: next }));
  }

  function setPermissions(next: PermissionDraft[]) {
    setDraft((prev) => ({ ...prev, permissions: next }));
  }

  function addDimensionFromEntityType(et: { key: string; name: string }) {
    let candidateKey = et.key;
    let suffix = 2;
    const existingKeys = new Set(draft.dimensions.map((d) => d.key));
    while (existingKeys.has(candidateKey)) {
      candidateKey = `${et.key}_${suffix++}`;
    }
    setDimensions([
      ...draft.dimensions,
      { key: candidateKey, name: et.name, entityType: et.key, dependsOn: "" },
    ]);
  }

  function applyPreset(id: SchemaPresetId) {
    setDraft(SCHEMA_PRESETS[id].build(entityTypes.map((et) => ({ key: et.key, name: et.name }))));
    setEditedKeys({});
    setShowPresets(false);
    setServerError(null);
  }

  function toggleProfileDimension(profileIdx: number, dimKey: string) {
    const prof = draft.profiles[profileIdx];
    if (!prof) return;
    const has = prof.dimensions.includes(dimKey);
    const nextDims = has
      ? prof.dimensions.filter((d) => d !== dimKey)
      : [...prof.dimensions, dimKey];
    const nextMultiple = has ? prof.multiple.filter((m) => m !== dimKey) : prof.multiple;
    const next = [...draft.profiles];
    next[profileIdx] = { ...prof, dimensions: nextDims, multiple: nextMultiple };
    setProfiles(next);
  }

  const permRules = useMemo(
    () =>
      draft.permissions
        .filter((p) => p.key.trim())
        .map((p) => ({ key: p.key.trim(), requires: p.requires.trim() || undefined })),
    [draft.permissions],
  );

  function attachPermissionToProfile(profileIdx: number, permKey: string) {
    const prof = draft.profiles[profileIdx];
    if (!prof) return;
    const current = prof.permissions ?? [];
    const nextPerms = current.includes(permKey)
      ? current
      : togglePermission(permRules, current, permKey);
    const next = [...draft.profiles];
    next[profileIdx] = { ...prof, permissions: nextPerms };
    setProfiles(next);
  }

  function toggleProfileAcceptedPermission(profileIdx: number, permKey: string) {
    const prof = draft.profiles[profileIdx];
    if (!prof) return;
    const nextAccepted = togglePermission(permRules, prof.permissions ?? [], permKey);
    const nextProfile: ProfileDraft = {
      ...prof,
      permissions: nextAccepted.length > 0 ? nextAccepted : undefined,
    };
    if (nextAccepted.length > 0) {
      let nextDefaults = prof.defaultPermissions.filter((k) =>
        profileAcceptsPermission(nextProfile, k),
      );
      for (const dk of [...nextDefaults]) {
        const req = permRules.find((r) => r.key === dk)?.requires;
        if (req && !nextDefaults.includes(req)) {
          nextDefaults = togglePermission(permRules, nextDefaults, dk);
        }
      }
      nextProfile.defaultPermissions = nextDefaults;
    }
    const next = [...draft.profiles];
    next[profileIdx] = nextProfile;
    setProfiles(next);
  }

  function toggleProfileDefaultPermission(profileIdx: number, permKey: string) {
    const prof = draft.profiles[profileIdx];
    if (!prof) return;
    const nextDefaults = togglePermission(permRules, prof.defaultPermissions, permKey);
    let nextAccepted = prof.permissions;
    if (nextAccepted && nextAccepted.length > 0) {
      const merged = new Set([...nextAccepted, ...nextDefaults]);
      nextAccepted = permRules.map((p) => p.key).filter((k) => merged.has(k));
    }
    const next = [...draft.profiles];
    next[profileIdx] = {
      ...prof,
      ...(nextAccepted && nextAccepted.length > 0 ? { permissions: nextAccepted } : {}),
      defaultPermissions: nextDefaults,
    };
    setProfiles(next);
  }

  async function handleSave() {
    setSaving(true);
    setServerError(null);
    try {
      const version = await saveSchema({
        clientId: client._id,
        ...toSchemaPayload(draft),
      });
      notify("Regras de acesso salvas", `Versão ${version}`);
    } catch (err) {
      setServerError(formatError(err));
    } finally {
      setSaving(false);
    }
  }

  async function handleCopyJson() {
    try {
      await navigator.clipboard.writeText(rawJson);
      setCopiedJson(true);
      setTimeout(() => setCopiedJson(false), 1800);
    } catch {
      // Ignora em ambientes sem clipboard
    }
  }

  return (
    <div className="grid gap-6">
      {/* Barra superior de ações */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" size="sm" onClick={() => setGuideOpen(true)}>
            <HelpCircle className="mr-1.5 h-4 w-4 text-gk-accent" />
            Como funciona?
          </Button>
          {!isEmpty ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setShowPresets((v) => !v)}
            >
              <Sparkles className="mr-1.5 h-3.5 w-3.5" />
              Modelos prontos
            </Button>
          ) : null}
          <Button type="button" variant="ghost" size="sm" onClick={() => setJsonOpen(true)}>
            <Code2 className="mr-1.5 h-3.5 w-3.5" />
            Ver JSON
          </Button>
        </div>

        <div className="flex items-center gap-3">
          {schema ? (
            <span className="font-mono text-xs text-gk-muted">v{schema.version}</span>
          ) : null}
          {!validation.valid ? (
            <span className="text-xs text-amber-300">Há avisos nos blocos abaixo</span>
          ) : null}
          <Button size="sm" onClick={() => void handleSave()} disabled={saving}>
            <Save className="mr-1.5 h-4 w-4" />
            {saving ? "Salvando..." : "Salvar schema"}
          </Button>
        </div>
      </div>

      {serverError ? (
        <p
          role="alert"
          className="rounded border border-red-500/40 bg-red-500/10 p-3 text-xs text-red-300"
        >
          {serverError}
        </p>
      ) : null}

      {/* Modelos prontos */}
      {isEmpty || showPresets ? (
        <HudPanel className="grid gap-3 p-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-gk-fg-strong">
                Comece com um modelo pronto
              </h2>
              <p className="text-xs text-gk-muted">
                Escolha a estrutura mais próxima do seu app e ajuste os blocos depois.
              </p>
            </div>
            {showPresets ? (
              <Button type="button" variant="ghost" size="sm" onClick={() => setShowPresets(false)}>
                <X className="h-4 w-4" />
              </Button>
            ) : null}
          </div>
          <div className="grid gap-3 md:grid-cols-3">
            {(Object.values(SCHEMA_PRESETS) as (typeof SCHEMA_PRESETS)[SchemaPresetId][]).map(
              (preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => applyPreset(preset.id)}
                  className="grid gap-1 rounded-lg border border-white/12 bg-black/25 p-3 text-left transition-colors hover:border-gk-accent/60 hover:bg-white/[0.04]"
                >
                  <span className="text-sm font-semibold text-gk-fg-strong">{preset.title}</span>
                  <span className="font-mono text-[11px] text-gk-accent">{preset.subtitle}</span>
                  <span className="mt-1 text-xs text-gk-muted">{preset.description}</span>
                </button>
              ),
            )}
          </div>
        </HudPanel>
      ) : null}

      <div className="grid items-start gap-6 xl:grid-cols-[1fr_390px]">
        {/* Coluna do construtor por blocos */}
        <div className="grid gap-6">
          <EntityTypesCatalog
            tenantId={tenantId}
            entityTypes={entityTypes}
            usedEntityTypes={usedEntityTypes}
            onAddDimension={addDimensionFromEntityType}
          />

          {/* Dimensões */}
          <HudPanel
            onDragOver={(e) => {
              e.preventDefault();
              setDropTarget("dimensions");
            }}
            onDragLeave={() => setDropTarget((cur) => (cur === "dimensions" ? null : cur))}
            onDrop={(e) => {
              e.preventDefault();
              setDropTarget(null);
              const payload = readDragPayload(e);
              if (payload?.kind === "entityType") {
                addDimensionFromEntityType({ key: payload.key, name: payload.name });
              }
            }}
            className={`grid gap-4 p-4 transition-colors ${
              dropTarget === "dimensions" ? "border-cyan-400/70 bg-cyan-500/5" : ""
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="font-semibold text-gk-fg-strong">Dimensões</h2>
                <p className="text-xs text-gk-muted">
                  Recorte por entidade (ex.: Loja, Regional). Arraste uma dimensão para dentro de um
                  Perfil para vincular.
                </p>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() =>
                  setDimensions([
                    ...draft.dimensions,
                    {
                      key: "",
                      name: "",
                      entityType: entityTypes[0]?.key ?? "",
                      dependsOn: "",
                    },
                  ])
                }
              >
                <Plus className="mr-1 h-3.5 w-3.5" />
                Dimensão
              </Button>
            </div>

            {draft.dimensions.length === 0 ? (
              <p className="rounded-lg border border-dashed border-white/10 p-3 text-xs text-gk-muted">
                Sem dimensões configuradas. Arraste um tipo de entidade acima para cá ou clique em{" "}
                <strong>+ Dimensão</strong> se o app restringe acesso por unidade/loja/área.
              </p>
            ) : null}

            {draft.dimensions.map((dim, idx) => (
              <div
                key={idx}
                className="grid gap-2 rounded-lg border border-white/10 bg-black/20 p-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  {dim.key.trim() ? (
                    <span
                      draggable
                      data-testid={`draggable-dim-${dim.key}`}
                      onDragStart={(e) => {
                        e.dataTransfer.setData(
                          "application/gatekey-block",
                          JSON.stringify({ kind: "dimension", key: dim.key.trim() }),
                        );
                      }}
                      className="inline-flex cursor-grab items-center gap-1 rounded border border-cyan-400/30 bg-cyan-500/10 px-2 py-0.5 font-mono text-[11px] text-cyan-200"
                    >
                      <GripVertical className="h-3 w-3" />
                      {dim.name.trim() || dim.key}
                    </span>
                  ) : (
                    <span className="text-[11px] text-gk-muted">Nova dimensão</span>
                  )}
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setDimensions(draft.dimensions.filter((_, j) => j !== idx))}
                  >
                    <Trash2 className="h-4 w-4 text-red-400" />
                  </Button>
                </div>

                <div className="grid gap-2 sm:grid-cols-4">
                  <Input
                    placeholder="Nome (ex: Loja)"
                    value={dim.name}
                    onChange={(e) => {
                      const nextName = e.target.value;
                      const next = [...draft.dimensions];
                      next[idx] = {
                        ...dim,
                        name: nextName,
                        key: editedKeys[`dim:${idx}`] ? dim.key : slugifyKey(nextName),
                      };
                      setDimensions(next);
                    }}
                  />
                  <Input
                    placeholder="key (ex: loja)"
                    value={dim.key}
                    onChange={(e) => {
                      setEditedKeys((prev) => ({ ...prev, [`dim:${idx}`]: true }));
                      const next = [...draft.dimensions];
                      next[idx] = { ...dim, key: e.target.value };
                      setDimensions(next);
                    }}
                  />
                  <select
                    aria-label="Tipo de entidade"
                    value={dim.entityType}
                    onChange={(e) => {
                      const next = [...draft.dimensions];
                      next[idx] = { ...dim, entityType: e.target.value };
                      setDimensions(next);
                    }}
                    className="h-10 rounded-md border border-white/15 bg-gk-surface px-2 text-sm text-gk-fg-strong"
                  >
                    <option value="">Tipo de entidade...</option>
                    {entityTypes.map((et) => (
                      <option key={et._id} value={et.key}>
                        {et.name} ({et.key})
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label="Depende de"
                    value={dim.dependsOn}
                    onChange={(e) => {
                      const next = [...draft.dimensions];
                      next[idx] = { ...dim, dependsOn: e.target.value };
                      setDimensions(next);
                    }}
                    className="h-10 rounded-md border border-white/15 bg-gk-surface px-2 text-sm text-gk-fg-strong"
                  >
                    <option value="">Sem dependência</option>
                    {draft.dimensions
                      .filter((_, j) => j !== idx && draft.dimensions[j]?.key)
                      .map((other) => (
                        <option key={other.key} value={other.key}>
                          depende de: {other.key}
                        </option>
                      ))}
                  </select>
                </div>

                <DimensionTypesAndLock
                  idx={idx}
                  dim={dim}
                  entityTypes={entityTypes}
                  entities={allEntities ?? []}
                  onChange={(nextDim) => {
                    const next = [...draft.dimensions];
                    next[idx] = nextDim;
                    setDimensions(next);
                  }}
                />

                <InlineErrors errors={validation.dimensions[idx]} />
              </div>
            ))}
          </HudPanel>

          {/* Perfis */}
          <HudPanel className="grid gap-4 p-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="font-semibold text-gk-fg-strong">Perfis</h2>
                <p className="text-xs text-gk-muted">
                  Nível ou papel do usuário. Solte Dimensões ou Permissões dentro do card para
                  vincular.
                </p>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() =>
                  setProfiles([
                    ...draft.profiles,
                    {
                      key: "",
                      name: "",
                      description: "",
                      dimensions: [],
                      multiple: [],
                      defaultPermissions: [],
                    },
                  ])
                }
              >
                <Plus className="mr-1 h-3.5 w-3.5" />
                Perfil
              </Button>
            </div>

            {draft.profiles.map((prof, idx) => {
              const isAdvOpen = Boolean(expandedAdvanced[idx]);
              const isExclusive = prof.exclusive ?? prof.dimensions.length === 0;
              const dropKey = `profile:${idx}`;

              return (
                <div
                  key={idx}
                  data-testid={`profile-dropzone-${idx}`}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDropTarget(dropKey);
                  }}
                  onDragLeave={() => setDropTarget((cur) => (cur === dropKey ? null : cur))}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDropTarget(null);
                    const payload = readDragPayload(e);
                    if (!payload) return;
                    if (payload.kind === "dimension" && !prof.dimensions.includes(payload.key)) {
                      toggleProfileDimension(idx, payload.key);
                    }
                    if (payload.kind === "permission") {
                      attachPermissionToProfile(idx, payload.key);
                    }
                  }}
                  className={`grid gap-3 rounded-lg border p-3 transition-colors ${
                    dropTarget === dropKey
                      ? "border-purple-400/70 bg-purple-500/10"
                      : "border-white/10 bg-black/20"
                  }`}
                >
                  <div className="grid gap-2 sm:grid-cols-4">
                    <Input
                      placeholder="Nome (ex: Administrador)"
                      value={prof.name}
                      onChange={(e) => {
                        const nextName = e.target.value;
                        const next = [...draft.profiles];
                        next[idx] = {
                          ...prof,
                          name: nextName,
                          key: editedKeys[`prof:${idx}`] ? prof.key : slugifyKey(nextName),
                        };
                        setProfiles(next);
                      }}
                    />
                    <Input
                      placeholder="key (ex: admin)"
                      value={prof.key}
                      onChange={(e) => {
                        setEditedKeys((prev) => ({ ...prev, [`prof:${idx}`]: true }));
                        const next = [...draft.profiles];
                        next[idx] = { ...prof, key: e.target.value };
                        setProfiles(next);
                      }}
                    />
                    <Input
                      placeholder="Descrição"
                      value={prof.description}
                      onChange={(e) => {
                        const next = [...draft.profiles];
                        next[idx] = { ...prof, description: e.target.value };
                        setProfiles(next);
                      }}
                    />
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[11px] text-gk-muted">
                        {isExclusive ? "exclusivo" : `${prof.dimensions.length} dim`}
                      </span>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => setProfiles(draft.profiles.filter((_, j) => j !== idx))}
                      >
                        <Trash2 className="h-4 w-4 text-red-400" />
                      </Button>
                    </div>
                  </div>

                  {/* Dimensões vinculadas */}
                  {draft.dimensions.length > 0 ? (
                    <div className="grid gap-1.5">
                      <span className="text-[11px] text-gk-muted">
                        Dimensões exigidas (clique ou arraste para cá):
                      </span>
                      <div className="flex flex-wrap gap-2">
                        {draft.dimensions
                          .filter((d) => d.key.trim())
                          .map((d) => {
                            const active = prof.dimensions.includes(d.key);
                            return (
                              <button
                                key={d.key}
                                type="button"
                                data-testid={
                                  active ? `profile-dim-chip-${idx}-${d.key}` : undefined
                                }
                                onClick={() => toggleProfileDimension(idx, d.key)}
                                className={`flex items-center gap-1.5 rounded border px-2 py-1 text-xs transition-colors ${
                                  active
                                    ? "border-cyan-400/50 bg-cyan-500/15 text-cyan-100"
                                    : "border-white/10 bg-white/5 text-gk-muted hover:text-gk-fg"
                                }`}
                              >
                                <span className="font-mono">{d.key}</span>
                                {active ? <X className="h-3 w-3" /> : <Plus className="h-3 w-3" />}
                              </button>
                            );
                          })}
                      </div>
                    </div>
                  ) : null}

                  {/* Toggle Regras avançadas */}
                  <div>
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedAdvanced((prev) => ({ ...prev, [idx]: !isAdvOpen }))
                      }
                      className="flex items-center gap-1 text-xs text-gk-accent hover:underline"
                    >
                      {isAdvOpen ? (
                        <ChevronUp className="h-3.5 w-3.5" />
                      ) : (
                        <ChevronDown className="h-3.5 w-3.5" />
                      )}
                      Regras avançadas do perfil
                    </button>

                    {isAdvOpen ? (
                      <div className="mt-2 grid gap-3 rounded-lg border border-white/10 bg-black/30 p-3 text-xs">
                        <div className="flex flex-wrap gap-4">
                          <label className="flex cursor-pointer items-center gap-1.5">
                            <input
                              type="checkbox"
                              checked={isExclusive}
                              onChange={(e) => {
                                const next = [...draft.profiles];
                                next[idx] = { ...prof, exclusive: e.target.checked };
                                setProfiles(next);
                              }}
                            />
                            <span>Exclusivo (não convive com outro acesso)</span>
                          </label>
                          <label className="flex cursor-pointer items-center gap-1.5">
                            <input
                              type="checkbox"
                              checked={Boolean(prof.managesUsers)}
                              onChange={(e) => {
                                const next = [...draft.profiles];
                                next[idx] = { ...prof, managesUsers: e.target.checked };
                                setProfiles(next);
                              }}
                            />
                            <span>Gerencia usuários deste app</span>
                          </label>
                          <label className="flex cursor-pointer items-center gap-1.5">
                            <input
                              type="checkbox"
                              checked={Boolean(prof.atLeastOne)}
                              onChange={(e) => {
                                const next = [...draft.profiles];
                                next[idx] = { ...prof, atLeastOne: e.target.checked };
                                setProfiles(next);
                              }}
                            />
                            <span>Obrigatório (ao menos 1 usuário)</span>
                          </label>
                        </div>

                        <div className="grid gap-1.5">
                          <span className="text-[11px] text-gk-muted">
                            Convite em nome do app (vazio = texto padrão):{" "}
                            {prof.invite?.sender.trim() || "Nome do app"} te convidou para{" "}
                            {prof.invite?.purpose.trim() || "…"}
                          </span>
                          {prof.dimensions[0] ? (
                            <span className="text-[11px] text-gk-muted">
                              Para citar o nome da entidade do convite, escreva{" "}
                              <code>{`{dimension.${prof.dimensions[0]}.name}`}</code>.
                            </span>
                          ) : null}
                          <div className="grid gap-2 sm:grid-cols-2">
                            <Input
                              aria-label="Quem convida"
                              placeholder="Quem convida (ex: Oficina Exemplo)"
                              maxLength={60}
                              value={prof.invite?.sender ?? ""}
                              onChange={(e) => {
                                const next = [...draft.profiles];
                                next[idx] = {
                                  ...prof,
                                  invite: {
                                    sender: e.target.value,
                                    purpose: prof.invite?.purpose ?? "",
                                  },
                                };
                                setProfiles(next);
                              }}
                            />
                            <Input
                              aria-label="Para quê"
                              placeholder="Para quê (ex: acompanhar seu carro)"
                              maxLength={80}
                              value={prof.invite?.purpose ?? ""}
                              onChange={(e) => {
                                const next = [...draft.profiles];
                                next[idx] = {
                                  ...prof,
                                  invite: {
                                    sender: prof.invite?.sender ?? "",
                                    purpose: e.target.value,
                                  },
                                };
                                setProfiles(next);
                              }}
                            />
                          </div>
                        </div>

                        {prof.dimensions.length > 0 ? (
                          <div className="grid gap-1">
                            <span className="text-[11px] text-gk-muted">
                              Dimensões que aceitam várias entidades num mesmo acesso:
                            </span>
                            <div className="flex flex-wrap gap-2">
                              {prof.dimensions.map((dk) => (
                                <label
                                  key={dk}
                                  className="flex cursor-pointer items-center gap-1.5"
                                >
                                  <input
                                    type="checkbox"
                                    checked={prof.multiple.includes(dk)}
                                    onChange={() => {
                                      const nextMult = prof.multiple.includes(dk)
                                        ? prof.multiple.filter((m) => m !== dk)
                                        : [...prof.multiple, dk];
                                      const next = [...draft.profiles];
                                      next[idx] = { ...prof, multiple: nextMult };
                                      setProfiles(next);
                                    }}
                                  />
                                  <span className="font-mono">{dk}</span>
                                </label>
                              ))}
                            </div>
                          </div>
                        ) : null}

                        {draft.permissions.some((p) => p.key.trim()) ? (
                          <div className="grid gap-1.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="text-[11px] text-gk-muted">
                                Permissões do perfil (sem nada em Aceita = aceita todas):
                              </span>
                            </div>
                            <div className="grid gap-1 rounded border border-white/10 bg-black/20 p-2">
                              <div className="grid grid-cols-[1fr_auto_auto] items-center gap-3 border-b border-white/10 pb-1 text-[10px] uppercase tracking-wider text-gk-muted">
                                <span>Permissão</span>
                                <span className="w-16 text-center">Aceita</span>
                                <span className="w-24 text-center">Vem marcada</span>
                              </div>
                              {draft.permissions
                                .filter((p) => p.key.trim())
                                .map((p) => {
                                  const key = p.key.trim();
                                  const acceptedChecked = prof.permissions?.includes(key) ?? false;
                                  const defaultChecked = prof.defaultPermissions.includes(key);
                                  return (
                                    <div
                                      key={key}
                                      className="grid grid-cols-[1fr_auto_auto] items-center gap-3 py-0.5"
                                    >
                                      <div className="min-w-0">
                                        <span className="font-mono text-gk-fg-strong">{key}</span>
                                        {p.description.trim() ? (
                                          <span className="ml-1.5 text-gk-muted">
                                            {p.description.trim()}
                                          </span>
                                        ) : null}
                                        {p.requires.trim() ? (
                                          <span className="ml-1.5 text-[10px] text-amber-300/90">
                                            (exige {p.requires.trim()})
                                          </span>
                                        ) : null}
                                      </div>
                                      <label className="flex w-16 cursor-pointer justify-center">
                                        <input
                                          type="checkbox"
                                          aria-label={`Aceita ${key}`}
                                          checked={acceptedChecked}
                                          onChange={() => toggleProfileAcceptedPermission(idx, key)}
                                        />
                                      </label>
                                      <label className="flex w-24 cursor-pointer justify-center">
                                        <input
                                          type="checkbox"
                                          aria-label={`Vem marcada ${key}`}
                                          checked={defaultChecked}
                                          onChange={() => toggleProfileDefaultPermission(idx, key)}
                                        />
                                      </label>
                                    </div>
                                  );
                                })}
                            </div>
                          </div>
                        ) : null}
                      </div>
                    ) : null}
                  </div>

                  <InlineErrors errors={validation.profiles[idx]} />
                </div>
              );
            })}
          </HudPanel>

          {/* Permissões */}
          <HudPanel className="grid gap-3 p-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="font-semibold text-gk-fg-strong">Permissões</h2>
                <p className="text-xs text-gk-muted">
                  Ações e extras do app (ex.: read, write, homologacao). Arraste para um Perfil para
                  restringir.
                </p>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() =>
                  setPermissions([...draft.permissions, { key: "", description: "", requires: "" }])
                }
              >
                <Plus className="mr-1 h-3.5 w-3.5" />
                Permissão
              </Button>
            </div>

            {draft.permissions.length === 0 ? (
              <p className="rounded-lg border border-dashed border-white/10 p-3 text-xs text-gk-muted">
                Sem permissões configuradas. Clique em <strong>+ Permissão</strong> se o app
                controla ações além do perfil.
              </p>
            ) : null}

            {draft.permissions.map((perm, idx) => (
              <div
                key={idx}
                className="grid gap-2 rounded border border-white/10 bg-black/20 p-2.5"
              >
                <div className="flex items-center gap-2">
                  {perm.key.trim() ? (
                    <span
                      draggable
                      onDragStart={(e) => {
                        e.dataTransfer.setData(
                          "application/gatekey-block",
                          JSON.stringify({ kind: "permission", key: perm.key.trim() }),
                        );
                      }}
                      className="cursor-grab text-gk-muted"
                      title="Arraste para um Perfil"
                    >
                      <GripVertical className="h-4 w-4" />
                    </span>
                  ) : null}
                  <Input
                    placeholder="key (ex: read)"
                    value={perm.key}
                    onChange={(e) => {
                      const next = [...draft.permissions];
                      next[idx] = { ...perm, key: e.target.value };
                      setPermissions(next);
                    }}
                  />
                  <Input
                    placeholder="Descrição"
                    value={perm.description}
                    onChange={(e) => {
                      const next = [...draft.permissions];
                      next[idx] = { ...perm, description: e.target.value };
                      setPermissions(next);
                    }}
                  />
                  <select
                    aria-label="Exige permissão"
                    value={perm.requires}
                    onChange={(e) => {
                      const next = [...draft.permissions];
                      next[idx] = { ...perm, requires: e.target.value };
                      setPermissions(next);
                    }}
                    className="h-10 rounded-md border border-white/15 bg-gk-surface px-2 text-xs text-gk-fg-strong"
                  >
                    <option value="">Não exige outra permissão</option>
                    {draft.permissions
                      .filter((_, j) => j !== idx && draft.permissions[j]?.key.trim())
                      .map((other) => (
                        <option key={other.key} value={other.key}>
                          exige: {other.key}
                        </option>
                      ))}
                  </select>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setPermissions(draft.permissions.filter((_, j) => j !== idx))}
                  >
                    <Trash2 className="h-4 w-4 text-red-400" />
                  </Button>
                </div>
                <InlineErrors errors={validation.permissions[idx]} />
              </div>
            ))}
          </HudPanel>
        </div>

        {/* Coluna do Preview ao vivo */}
        <AccessSchemaPreview
          tenantId={tenantId}
          clientId={client.clientId}
          mappers={client.mappers}
          draft={draft}
        />
      </div>

      {/* Guia visual */}
      <AccessSchemaGuideModal
        open={guideOpen}
        onOpenChange={setGuideOpen}
        onLoadExample={() => {
          setDraft(GUIDE_EXAMPLE_SCHEMA);
          setEditedKeys({});
        }}
      />

      {/* Ver JSON */}
      <Dialog open={jsonOpen} onOpenChange={setJsonOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>JSON das regras de acesso</DialogTitle>
            <DialogDescription>
              Mesmo formato usado pelas ferramentas MCP (
              <code className="font-mono">access_schema_set</code>).
            </DialogDescription>
          </DialogHeader>
          <pre
            data-testid="schema-raw-json"
            className="max-h-96 overflow-auto rounded-lg border border-white/10 bg-black/50 p-3 font-mono text-xs text-emerald-200"
          >
            {rawJson}
          </pre>
          <DialogFooter>
            <Button type="button" variant="outline" size="sm" onClick={() => void handleCopyJson()}>
              {copiedJson ? (
                <Check className="mr-1.5 h-3.5 w-3.5" />
              ) : (
                <Copy className="mr-1.5 h-3.5 w-3.5" />
              )}
              {copiedJson ? "Copiado" : "Copiar JSON"}
            </Button>
            <Button type="button" size="sm" onClick={() => setJsonOpen(false)}>
              Fechar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export function AccessSchemaSection() {
  const { selectedTenantId } = useAdminContext();
  const { clients, selectedClientId, setSelectedClientId } = useTenantClients();

  const selectedClient = clients?.find((c) => c._id === selectedClientId) ?? null;

  const schema = useQuery(
    api.admin.accessSchema.get,
    selectedClientId ? { clientId: selectedClientId } : "skip",
  );
  const entityTypes = useQuery(
    api.admin.entities.listTypes,
    selectedTenantId ? { tenantId: selectedTenantId } : "skip",
  );

  return (
    <div className="grid gap-6">
      <SectionTitle>Regras de acesso</SectionTitle>

      <ClientSelector
        clients={clients}
        selectedClientId={selectedClientId}
        onSelect={setSelectedClientId}
      />

      {selectedTenantId && selectedClient ? (
        <AccessSchemaEditor
          key={`${selectedClient._id}:${schema?.version ?? "empty"}`}
          tenantId={selectedTenantId}
          client={selectedClient}
          schema={schema}
          entityTypes={entityTypes ?? []}
        />
      ) : null}
    </div>
  );
}
