import { Button, HudPanel, Label } from "@gatekey/ui";
import { useQuery } from "convex/react";
import { Check, Copy, Eye, KeyRound, Users } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { api, type Id } from "../../lib/convexApi";
import { toggleModifier } from "./UserAppAccessCard";
import {
  buildPreviewTokenClaims,
  type ClientSummary,
  type DimensionDraft,
  type PreviewEntity,
  type ProfileDraft,
  type SchemaDraft,
} from "./accessSchemaBuilder";

type Props = {
  tenantId: Id<"tenants">;
  clientId: string;
  mappers?: ClientSummary["mappers"];
  draft: SchemaDraft;
};

function makeFallbackEntities(entityType: string): PreviewEntity[] {
  return [
    {
      _id: `exemplo_${entityType}_1`,
      name: `${entityType} Exemplo A`,
      externalId: `${entityType}-a`,
      type: entityType,
    },
    {
      _id: `exemplo_${entityType}_2`,
      name: `${entityType} Exemplo B`,
      externalId: `${entityType}-b`,
      type: entityType,
    },
  ];
}

function EntityTypeCollector({
  tenantId,
  entityType,
  onData,
}: {
  tenantId: Id<"tenants">;
  entityType: string;
  onData: (type: string, items: PreviewEntity[], isFallback: boolean) => void;
}) {
  const rows = useQuery(api.admin.entities.listByType, { tenantId, type: entityType });

  useEffect(() => {
    if (!rows) return;
    if (rows.length > 0) {
      onData(
        entityType,
        rows.map((r) => ({
          _id: r._id,
          name: r.name,
          externalId: r.externalId,
          type: r.type,
          parentId: r.parentId,
        })),
        false,
      );
    } else {
      onData(entityType, makeFallbackEntities(entityType), true);
    }
  }, [entityType, onData, rows]);

  return null;
}

function detectFormatLabel(draft: SchemaDraft): { title: string; hint: string } {
  const isExclusive = (p: ProfileDraft) => p.exclusive ?? p.dimensions.length === 0;
  const flat = draft.profiles.every((p) => p.dimensions.length === 0 && isExclusive(p));
  if (
    draft.profiles.length === 1 &&
    flat &&
    (draft.profiles[0]?.modifiers === undefined
      ? draft.modifiers.length === 0
      : draft.profiles[0].modifiers.length === 0) &&
    draft.scopes.length === 0
  ) {
    return {
      title: "Acesso simples",
      hint: "Na tela de Usuários aparece só um botão de Liberar/Revogar.",
    };
  }
  if (flat) {
    return {
      title: "Níveis de acesso",
      hint: "Na tela de Usuários aparece um seletor de nível único.",
    };
  }
  return {
    title: "Acesso por entidade",
    hint: "Na tela de Usuários permite montar acessos por dimensão e acumular papéis.",
  };
}

function PreviewDimensionGroup({
  id,
  label,
  multiple,
  entities,
  isFallback,
  selectedIds,
  onChange,
}: {
  id: string;
  label: string;
  multiple: boolean;
  entities: PreviewEntity[];
  isFallback: boolean;
  selectedIds: string[];
  onChange: (nextIds: string[]) => void;
}) {
  return (
    <div className="grid gap-1.5">
      <div className="flex items-center justify-between gap-2">
        <Label htmlFor={id}>{label}</Label>
        {isFallback ? (
          <span className="text-[10px] text-amber-300/90">exemplos (sem itens em Entidades)</span>
        ) : null}
      </div>
      {entities.length === 0 ? (
        <p className="text-xs text-gk-muted">Nenhuma opção cadastrada para este vínculo.</p>
      ) : multiple ? (
        <div className="flex flex-wrap gap-1.5">
          {entities.map((ent) => {
            const checked = selectedIds.includes(ent._id);
            return (
              <label
                key={ent._id}
                className="flex cursor-pointer items-center gap-1.5 rounded border border-white/10 bg-white/5 px-2 py-1 text-xs text-gk-fg"
              >
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() =>
                    onChange(
                      checked
                        ? selectedIds.filter((x) => x !== ent._id)
                        : [...selectedIds, ent._id],
                    )
                  }
                />
                <span>{ent.name}</span>
              </label>
            );
          })}
        </div>
      ) : (
        <select
          id={id}
          value={selectedIds[0] ?? ""}
          onChange={(e) => onChange(e.target.value ? [e.target.value] : [])}
          className="h-9 w-full min-w-0 rounded-md border border-white/15 bg-gk-surface px-2.5 text-xs text-gk-fg-strong focus:border-gk-accent focus:outline-none"
        >
          <option value="">Selecione...</option>
          {entities.map((ent) => (
            <option key={ent._id} value={ent._id}>
              {ent.name}
            </option>
          ))}
        </select>
      )}
    </div>
  );
}

function PreviewDimensionField({
  dimension,
  multiple,
  entities,
  isFallback,
  selectedIds,
  parentEntities,
  onChange,
}: {
  dimension: DimensionDraft;
  multiple: boolean;
  entities: PreviewEntity[];
  isFallback: boolean;
  selectedIds: string[];
  parentEntities: PreviewEntity[];
  onChange: (nextIds: string[]) => void;
}) {
  const label = dimension.name.trim() || dimension.key.trim() || "Dimensão";

  if (dimension.dependsOn && parentEntities.length > 1) {
    return (
      <div className="grid gap-2.5">
        {parentEntities.map((parent) => {
          const groupEntities = isFallback
            ? entities
            : entities.filter((e) => e.parentId === parent._id);
          const groupIds = new Set(groupEntities.map((e) => e._id));
          const groupSelected = selectedIds.filter((id) => groupIds.has(id));
          return (
            <PreviewDimensionGroup
              key={parent._id}
              id={`preview-dim-${dimension.key}-${parent._id}`}
              label={`${label} · ${parent.name}`}
              multiple={multiple}
              entities={groupEntities}
              isFallback={isFallback}
              selectedIds={groupSelected}
              onChange={(nextGroupIds) => {
                const others = selectedIds.filter((id) => !groupIds.has(id));
                onChange([...others, ...nextGroupIds]);
              }}
            />
          );
        })}
      </div>
    );
  }

  const singleParentId = parentEntities[0]?._id;
  const filtered =
    !dimension.dependsOn || !singleParentId || isFallback
      ? entities
      : entities.filter((e) => e.parentId === singleParentId);

  return (
    <PreviewDimensionGroup
      id={`preview-dim-${dimension.key}`}
      label={label}
      multiple={multiple}
      entities={filtered}
      isFallback={isFallback}
      selectedIds={selectedIds}
      onChange={onChange}
    />
  );
}

export function AccessSchemaPreview({ tenantId, clientId, mappers, draft }: Props) {
  const [tab, setTab] = useState<"grant" | "jwt">("grant");
  const [selectedProfile, setSelectedProfile] = useState<string>("");
  const [selectedScopes, setSelectedScopes] = useState<string[]>([]);
  const [selectedModifiers, setSelectedModifiers] = useState<string[]>([]);
  const [selectedDims, setSelectedDims] = useState<Record<string, string[]>>({});
  const [copied, setCopied] = useState(false);
  const [entitiesMap, setEntitiesMap] = useState<
    Record<string, { items: PreviewEntity[]; isFallback: boolean }>
  >({});

  const uniqueEntityTypes = useMemo(
    () => [...new Set(draft.dimensions.map((d) => d.entityType.trim()).filter(Boolean))],
    [draft.dimensions],
  );

  const handleEntityData = useMemo(
    () => (type: string, items: PreviewEntity[], isFallback: boolean) => {
      setEntitiesMap((prev) => {
        const cur = prev[type];
        if (
          cur &&
          cur.isFallback === isFallback &&
          cur.items.length === items.length &&
          cur.items.every((x, i) => x._id === items[i]?._id && x.name === items[i]?.name)
        ) {
          return prev;
        }
        return { ...prev, [type]: { items, isFallback } };
      });
    },
    [],
  );

  const activeProfileKey = draft.profiles.some((p) => p.key === selectedProfile)
    ? selectedProfile
    : (draft.profiles[0]?.key ?? "");

  const activeProfile = draft.profiles.find((p) => p.key === activeProfileKey);

  const allowedModifiers = useMemo(() => {
    if (!activeProfile) return [];
    if (activeProfile.modifiers === undefined) return draft.modifiers;
    return draft.modifiers.filter((m) => activeProfile.modifiers?.includes(m.key));
  }, [activeProfile, draft.modifiers]);

  const effectiveDims = useMemo(() => {
    const out: Array<{ dimension: string; entityId: string }> = [];
    for (const dimKey of activeProfile?.dimensions ?? []) {
      const def = draft.dimensions.find((d) => d.key === dimKey);
      if (!def) continue;
      const list = entitiesMap[def.entityType]?.items ?? makeFallbackEntities(def.entityType);
      const chosen = selectedDims[dimKey]?.filter((id) => list.some((e) => e._id === id)) ?? [];
      const finalIds = chosen.length > 0 ? chosen : list[0] ? [list[0]._id] : [];
      for (const id of finalIds) out.push({ dimension: dimKey, entityId: id });
    }
    return out;
  }, [activeProfile, draft.dimensions, entitiesMap, selectedDims]);

  const entitiesByType = useMemo(() => {
    const out: Record<string, PreviewEntity[]> = {};
    for (const t of uniqueEntityTypes) {
      out[t] = entitiesMap[t]?.items ?? makeFallbackEntities(t);
    }
    return out;
  }, [entitiesMap, uniqueEntityTypes]);

  const jwtClaims = useMemo(
    () =>
      buildPreviewTokenClaims({
        draft,
        clientId,
        mappers,
        grant: {
          profile: activeProfileKey,
          scopes: selectedScopes,
          modifiers: selectedModifiers,
          dimensions: effectiveDims,
        },
        entitiesByType,
      }),
    [
      activeProfileKey,
      clientId,
      draft,
      effectiveDims,
      entitiesByType,
      mappers,
      selectedModifiers,
      selectedScopes,
    ],
  );

  const jwtJson = useMemo(() => JSON.stringify(jwtClaims, null, 2), [jwtClaims]);
  const format = detectFormatLabel(draft);

  function handleProfileChange(nextKey: string) {
    setSelectedProfile(nextKey);
    const prof = draft.profiles.find((p) => p.key === nextKey);
    setSelectedScopes(prof?.defaultScopes ?? []);
    setSelectedModifiers([]);
  }

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(jwtJson);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignora em ambientes sem clipboard
    }
  }

  return (
    <HudPanel className="min-w-0 xl:sticky xl:top-6">
      <div className="grid min-w-0 gap-4 overflow-x-hidden p-4 xl:max-h-[calc(100vh-3rem)] xl:overflow-y-auto">
        {uniqueEntityTypes.map((entityType) => (
          <EntityTypeCollector
            key={entityType}
            tenantId={tenantId}
            entityType={entityType}
            onData={handleEntityData}
          />
        ))}

        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Eye className="h-4 w-4 text-gk-accent" />
            <h2 className="text-sm font-semibold text-gk-fg-strong">Preview ao vivo</h2>
          </div>
          <span className="rounded border border-white/15 bg-white/5 px-2 py-0.5 font-mono text-[10px] text-gk-accent">
            {format.title}
          </span>
        </div>

        <p className="text-xs text-gk-muted">{format.hint}</p>

        <div
          role="tablist"
          className="grid grid-cols-2 gap-1 rounded-lg border border-white/10 bg-black/30 p-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={tab === "grant"}
            onClick={() => setTab("grant")}
            className={`flex items-center justify-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors ${
              tab === "grant" ? "bg-white/10 text-gk-fg-strong" : "text-gk-muted hover:text-gk-fg"
            }`}
          >
            <Users className="h-3.5 w-3.5" />
            Tela de concessão
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "jwt"}
            onClick={() => setTab("jwt")}
            className={`flex items-center justify-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors ${
              tab === "jwt" ? "bg-white/10 text-gk-fg-strong" : "text-gk-muted hover:text-gk-fg"
            }`}
          >
            <KeyRound className="h-3.5 w-3.5" />
            Token JWT
          </button>
        </div>

        {draft.profiles.length === 0 ? (
          <div className="rounded-lg border border-dashed border-white/15 p-4 text-center text-xs text-gk-muted">
            Adicione ao menos um Perfil (ou escolha um modelo pronto) para simular a concessão e o
            Token JWT.
          </div>
        ) : tab === "grant" ? (
          <div className="grid min-w-0 gap-3 rounded-lg border border-white/10 bg-black/25 p-3">
            <div className="grid min-w-0 gap-1.5">
              <Label htmlFor="preview-profile-select">Perfil (simulação)</Label>
              <select
                id="preview-profile-select"
                value={activeProfileKey}
                onChange={(e) => handleProfileChange(e.target.value)}
                className="h-9 w-full min-w-0 rounded-md border border-white/15 bg-gk-surface px-2.5 text-xs text-gk-fg-strong focus:border-gk-accent focus:outline-none"
              >
                {draft.profiles.map((p, idx) => (
                  <option key={`${p.key}-${idx}`} value={p.key}>
                    {p.name.trim() ? `${p.name} (${p.key})` : p.key || "(sem chave)"}
                  </option>
                ))}
              </select>
            </div>

            {activeProfile ? (
              <div className="flex flex-wrap gap-1.5">
                <span className="rounded border border-white/10 bg-white/5 px-2 py-0.5 text-[10px] text-gk-muted">
                  {(activeProfile.exclusive ?? activeProfile.dimensions.length === 0)
                    ? "Exclusivo (não acumula)"
                    : "Pode acumular com outros"}
                </span>
                {activeProfile.managesUsers ? (
                  <span className="rounded border border-emerald-400/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] text-emerald-200">
                    Gerencia usuários do app
                  </span>
                ) : null}
                {activeProfile.atLeastOne ? (
                  <span className="rounded border border-amber-400/30 bg-amber-500/10 px-2 py-0.5 text-[10px] text-amber-200">
                    Obrigatório (ao menos 1)
                  </span>
                ) : null}
              </div>
            ) : null}

            {activeProfile?.dimensions.map((dimKey) => {
              const def = draft.dimensions.find((d) => d.key === dimKey);
              if (!def) return null;
              const entry = entitiesMap[def.entityType];
              const items = entry?.items ?? makeFallbackEntities(def.entityType);
              const isFallback = entry ? entry.isFallback : true;

              let parentEntities: PreviewEntity[] = [];
              if (def.dependsOn) {
                const parentDef = draft.dimensions.find((d) => d.key === def.dependsOn);
                const parentList = parentDef
                  ? (entitiesMap[parentDef.entityType]?.items ??
                    makeFallbackEntities(parentDef.entityType))
                  : [];
                const parentSelectedIds =
                  selectedDims[def.dependsOn] ?? (parentList[0] ? [parentList[0]._id] : []);
                parentEntities = parentList.filter((e) => parentSelectedIds.includes(e._id));
              }

              return (
                <PreviewDimensionField
                  key={dimKey}
                  dimension={def}
                  multiple={activeProfile.multiple.includes(dimKey)}
                  entities={items}
                  isFallback={isFallback}
                  selectedIds={selectedDims[dimKey] ?? (items[0] ? [items[0]._id] : [])}
                  parentEntities={parentEntities}
                  onChange={(nextIds) => setSelectedDims({ ...selectedDims, [dimKey]: nextIds })}
                />
              );
            })}

            {draft.scopes.length > 0 ? (
              <div className="grid gap-1.5">
                <Label>Escopos</Label>
                <div className="flex flex-wrap gap-1.5">
                  {draft.scopes.map((s, idx) => (
                    <label
                      key={`${s.key}-${idx}`}
                      className="flex cursor-pointer items-center gap-1.5 rounded border border-white/10 bg-white/5 px-2 py-1 text-xs text-gk-fg"
                    >
                      <input
                        type="checkbox"
                        checked={selectedScopes.includes(s.key)}
                        onChange={() =>
                          setSelectedScopes(
                            selectedScopes.includes(s.key)
                              ? selectedScopes.filter((x) => x !== s.key)
                              : [...selectedScopes, s.key],
                          )
                        }
                      />
                      <span className="font-mono">{s.key || "escopo"}</span>
                    </label>
                  ))}
                </div>
              </div>
            ) : null}

            {allowedModifiers.length > 0 ? (
              <div className="grid gap-1.5">
                <Label>Modificadores</Label>
                <div className="flex flex-wrap gap-1.5">
                  {allowedModifiers.map((m, idx) => (
                    <label
                      key={`${m.key}-${idx}`}
                      title={m.requires ? `Exige: ${m.requires}` : undefined}
                      className="flex cursor-pointer items-center gap-1.5 rounded border border-white/10 bg-white/5 px-2 py-1 text-xs text-gk-fg"
                    >
                      <input
                        type="checkbox"
                        checked={selectedModifiers.includes(m.key)}
                        onChange={() =>
                          setSelectedModifiers(
                            toggleModifier(
                              draft.modifiers.map((x) => ({
                                key: x.key,
                                description: x.description || undefined,
                                requires: x.requires || undefined,
                              })),
                              selectedModifiers,
                              m.key,
                            ),
                          )
                        }
                      />
                      <span>{m.description.trim() || m.key}</span>
                    </label>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        ) : (
          <div className="grid min-w-0 gap-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] text-gk-muted">
                {mappers && mappers.length > 0
                  ? `${mappers.length} mapper(s) do client aplicados`
                  : "Claims padrão do GateKey"}
              </span>
              <Button type="button" variant="outline" size="sm" onClick={() => void handleCopy()}>
                {copied ? (
                  <Check className="mr-1 h-3.5 w-3.5" />
                ) : (
                  <Copy className="mr-1 h-3.5 w-3.5" />
                )}
                {copied ? "Copiado" : "Copiar JSON"}
              </Button>
            </div>
            <pre
              data-testid="jwt-preview-json"
              className="max-h-80 min-w-0 overflow-y-auto overflow-x-hidden whitespace-pre-wrap break-words rounded-lg border border-white/10 bg-black/50 p-3 font-mono text-[11px] leading-relaxed text-emerald-200"
            >
              {jwtJson}
            </pre>
          </div>
        )}
      </div>
    </HudPanel>
  );
}
