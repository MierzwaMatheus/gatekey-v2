import { Button, Label } from "@gatekey/ui";
import { useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { Plus, X } from "lucide-react";
import { createContext, useContext, useState, type ReactNode } from "react";
import { api, type Id } from "../../lib/convexApi";
import { dimensionCandidates, dimensionTypeKeys } from "./accessSchemaBuilder";
import { formatError } from "./adminUtils";

type UserApp = FunctionReturnType<typeof api.admin.users.overview>["apps"][number];
export type Schema = NonNullable<UserApp["schema"]>;
type Profile = Schema["profiles"][number];
type Modifier = Schema["modifiers"][number];

/** Grant como o painel mostra: do usuário (com _id) ou guardado no convite (sem _id). */
export type GrantLike = {
  _id?: string;
  profile: string;
  scopes: string[];
  modifiers: string[];
  dimensions: { dimension: string; entityId: Id<"entities"> }[];
};

export type GrantInput = {
  profile: string;
  scopes?: string[];
  modifiers?: string[];
  dimensions?: { dimension: string; entityId: Id<"entities"> }[];
};

export type AppCardData = {
  client: { _id: Id<"clients">; clientId: string; name: string; disabled: boolean };
  schema: Schema | null;
  grants: GrantLike[];
  access?: UserApp["access"];
  suspended?: boolean;
};

const profileLabel = (p: { key: string; name?: string }) => p.name ?? p.key;
const itemLabel = (m: { key: string; description?: string }) => m.description ?? m.key;
const dimLabel = (d: { key: string; name?: string }) => d.name ?? d.key;
const isExclusive = (p: Profile) => p.exclusive ?? p.dimensions.length === 0;

/** Modificadores que o perfil aceita (ausente na definição = todos os do app). */
function allowedModifiers(schema: Schema, profile: Profile | undefined): Modifier[] {
  if (!profile) return [];
  return schema.modifiers.filter((m) => !profile.modifiers || profile.modifiers.includes(m.key));
}

/** Como o app aparece no painel, pelo JSON dele. */
function layoutOf(schema: Schema): "simple" | "levels" | "matrix" {
  const flat = schema.profiles.every((p) => p.dimensions.length === 0 && isExclusive(p));
  if (
    schema.profiles.length === 1 &&
    flat &&
    allowedModifiers(schema, schema.profiles[0]).length === 0 &&
    schema.scopes.length === 0
  ) {
    return "simple";
  }
  return flat ? "levels" : "matrix";
}

const toInput = (g: GrantLike): GrantInput => ({
  profile: g.profile,
  scopes: g.scopes,
  modifiers: g.modifiers,
  dimensions: g.dimensions,
});

/** Marca/desmarca respeitando "exige": marcar puxa o exigido, desmarcar solta os dependentes. */
export function toggleModifier(modifiers: Modifier[], selected: string[], key: string): string[] {
  if (selected.includes(key)) {
    const drop = new Set([key]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const m of modifiers) {
        if (m.requires && drop.has(m.requires) && !drop.has(m.key)) {
          drop.add(m.key);
          changed = true;
        }
      }
    }
    return selected.filter((k) => !drop.has(k));
  }
  const next = new Set([...selected, key]);
  let req = modifiers.find((m) => m.key === key)?.requires;
  while (req && !next.has(req)) {
    next.add(req);
    req = modifiers.find((m) => m.key === req)?.requires;
  }
  return modifiers.map((m) => m.key).filter((k) => next.has(k));
}

const toggle = (xs: string[], k: string) =>
  xs.includes(k) ? xs.filter((x) => x !== k) : [...xs, k];

export type ScopedEntity = {
  _id: Id<"entities">;
  name: string;
  type: string;
  parentId?: Id<"entities">;
};

const ScopedEntitiesContext = createContext<ScopedEntity[] | null>(null);

function useTenantEntities(tenantId: Id<"tenants">): ScopedEntity[] {
  const scoped = useContext(ScopedEntitiesContext);
  const queried = useQuery(api.admin.entities.listAll, scoped ? "skip" : { tenantId });
  return scoped ?? queried ?? [];
}

/** Nome do tipo de entidade; na gestão delegada (sem acesso aos tipos) fica a chave. */
function useTypeNames(tenantId: Id<"tenants">): (key: string) => string {
  const scoped = useContext(ScopedEntitiesContext);
  const types = useQuery(api.admin.entities.listTypes, scoped ? "skip" : { tenantId });
  return (key) => types?.find((t) => t.key === key)?.name ?? key;
}

/** Entidades que cabem na dimensão. Na gestão delegada a lista já vem restrita ao gestor. */
function useDimensionEntities(
  tenantId: Id<"tenants">,
  dimension: Schema["dimensions"][number] | undefined,
): ScopedEntity[] {
  const scoped = useContext(ScopedEntitiesContext);
  const all = useTenantEntities(tenantId);
  if (!dimension) return [];
  return dimensionCandidates(scoped ? { ...dimension, within: undefined } : dimension, all);
}

function EntityName({ tenantId, id }: { tenantId: Id<"tenants">; id: string }) {
  const entities = useTenantEntities(tenantId);
  return <>{entities.find((e) => e._id === id)?.name ?? "…"}</>;
}

function Chip({ children }: { children: ReactNode }) {
  return (
    <span className="rounded border border-white/15 bg-white/5 px-2 py-0.5 text-xs text-gk-fg">
      {children}
    </span>
  );
}

function CheckList({
  idPrefix,
  items,
  selected,
  onToggle,
}: {
  idPrefix: string;
  items: { key: string; label: string; hint?: string }[];
  selected: string[];
  onToggle: (key: string) => void;
}) {
  if (items.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {items.map((m) => (
        <label
          key={m.key}
          htmlFor={`${idPrefix}-${m.key}`}
          title={m.hint}
          className="flex cursor-pointer items-center gap-1.5 rounded border border-white/10 bg-white/5 px-2.5 py-1 text-xs text-gk-fg"
        >
          <input
            id={`${idPrefix}-${m.key}`}
            type="checkbox"
            checked={selected.includes(m.key)}
            onChange={() => onToggle(m.key)}
          />
          {m.label}
        </label>
      ))}
    </div>
  );
}

function modifierItems(schema: Schema, list: Modifier[]) {
  return list.map((m) => {
    const req = m.requires ? schema.modifiers.find((x) => x.key === m.requires) : undefined;
    return { key: m.key, label: itemLabel(m), hint: req ? `Exige: ${itemLabel(req)}` : undefined };
  });
}

const selectClass =
  "h-10 rounded-md border border-white/15 bg-gk-surface px-3 text-sm text-gk-fg-strong focus:border-gk-accent focus:outline-none";

function DimensionGroup({
  id,
  label,
  multiple,
  entities,
  values,
  onChange,
  groupLabel,
}: {
  id: string;
  label: string;
  multiple: boolean;
  entities: { _id: string; name: string; type: string }[];
  values: string[];
  onChange: (values: string[]) => void;
  /** Com mais de um tipo na dimensão: separa a lista por tipo, com este rótulo. */
  groupLabel?: (type: string) => string;
}) {
  const groups = groupLabel
    ? [...new Set(entities.map((e) => e.type))].map((type) => ({
        type,
        label: groupLabel(type),
        items: entities.filter((e) => e.type === type),
      }))
    : null;
  if (multiple) {
    return (
      <fieldset className="grid gap-1.5">
        <legend className="mb-1 text-sm font-medium text-gk-fg-strong">{label}</legend>
        {groups ? (
          groups.map((g) => (
            <div key={g.type} className="grid gap-1">
              <p className="text-xs text-gk-muted">{g.label}</p>
              <CheckList
                idPrefix={`${id}-${g.type}`}
                items={g.items.map((e) => ({ key: e._id, label: e.name }))}
                selected={values}
                onToggle={(k) => onChange(toggle(values, k))}
              />
            </div>
          ))
        ) : (
          <CheckList
            idPrefix={id}
            items={entities.map((e) => ({ key: e._id, label: e.name }))}
            selected={values}
            onToggle={(k) => onChange(toggle(values, k))}
          />
        )}
        {entities.length === 0 ? (
          <p className="text-xs text-gk-muted">Nenhum cadastrado em Entidades.</p>
        ) : null}
      </fieldset>
    );
  }
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <select
        id={id}
        value={values[0] ?? ""}
        onChange={(e) => onChange(e.target.value ? [e.target.value] : [])}
        className={selectClass}
      >
        <option value="">Selecione...</option>
        {groups
          ? groups.map((g) => (
              <optgroup key={g.type} label={g.label}>
                {g.items.map((e) => (
                  <option key={e._id} value={e._id}>
                    {e.name}
                  </option>
                ))}
              </optgroup>
            ))
          : entities.map((e) => (
              <option key={e._id} value={e._id}>
                {e.name}
              </option>
            ))}
      </select>
    </div>
  );
}

function DimensionField({
  id,
  tenantId,
  dimension,
  multiple,
  values,
  parentEntityIds,
  parentDimension,
  onChange,
}: {
  id: string;
  tenantId: Id<"tenants">;
  dimension: Schema["dimensions"][number];
  multiple: boolean;
  values: string[];
  parentEntityIds: string[];
  parentDimension?: Schema["dimensions"][number];
  onChange: (values: string[]) => void;
}) {
  const allEntities = useDimensionEntities(tenantId, dimension);
  const parentEntitiesAll = useDimensionEntities(tenantId, parentDimension);
  const typeName = useTypeNames(tenantId);
  const groupLabel = dimensionTypeKeys(dimension).length > 1 ? typeName : undefined;
  const selectedParents = parentDimension
    ? parentEntitiesAll.filter((p) => parentEntityIds.includes(p._id))
    : [];

  if (dimension.dependsOn && selectedParents.length > 1) {
    return (
      <div className="grid gap-2.5">
        {selectedParents.map((parent) => {
          const groupEntities = allEntities.filter((e) => e.parentId === parent._id);
          const groupIds = new Set<string>(groupEntities.map((e) => e._id));
          const groupSelected = values.filter((v) => groupIds.has(v));
          return (
            <DimensionGroup
              key={parent._id}
              id={`${id}-${parent._id}`}
              label={`${dimLabel(dimension)} · ${parent.name}`}
              multiple={multiple}
              entities={groupEntities}
              groupLabel={groupLabel}
              values={groupSelected}
              onChange={(nextGroup) => {
                const others = values.filter((v) => !groupIds.has(v));
                onChange([...others, ...nextGroup]);
              }}
            />
          );
        })}
      </div>
    );
  }

  const singleParentId = parentEntityIds[0];
  const entities = allEntities.filter(
    (e) => !dimension.dependsOn || !singleParentId || e.parentId === singleParentId,
  );

  return (
    <DimensionGroup
      id={id}
      label={dimLabel(dimension)}
      multiple={multiple}
      entities={entities}
      groupLabel={groupLabel}
      values={values}
      onChange={onChange}
    />
  );
}

export type GrantValue = {
  profile: string;
  scopes: string[];
  modifiers: string[];
  dimensions: { dimension: string; entityId: string }[];
};

/** Pronto para salvar: perfil escolhido e todas as dimensões dele preenchidas. */
export function isGrantReady(schema: Schema, value: GrantValue): boolean {
  const profile = schema.profiles.find((p) => p.key === value.profile);
  return (
    profile !== undefined &&
    profile.dimensions.every((d) => value.dimensions.some((x) => x.dimension === d))
  );
}

/**
 * Campos de um acesso (perfil, dimensões, modificadores, escopos), controlado por fora.
 * Usado no painel do usuário e no acesso em lote (base e ajuste de cada linha).
 */
export function GrantEditor({
  idPrefix,
  tenantId,
  schema,
  value,
  onChange,
  lockProfile = false,
}: {
  idPrefix: string;
  tenantId: Id<"tenants">;
  schema: Schema;
  value: GrantValue;
  onChange: (next: GrantValue) => void;
  /** Perfil fixo (ajuste de uma linha do lote). */
  lockProfile?: boolean;
}) {
  const profile = schema.profiles.find((p) => p.key === value.profile);
  const dims: Record<string, string[]> = {};
  for (const d of value.dimensions) dims[d.dimension] = [...(dims[d.dimension] ?? []), d.entityId];
  const setDims = (next: Record<string, string[]>) =>
    onChange({
      ...value,
      dimensions: (profile?.dimensions ?? []).flatMap((dk) =>
        (next[dk] ?? []).map((entityId) => ({ dimension: dk, entityId })),
      ),
    });
  const mods = allowedModifiers(schema, profile);

  return (
    <div className="grid gap-3">
      {lockProfile ? null : (
        <div className="grid gap-1.5">
          <Label htmlFor={`${idPrefix}-perfil`}>Perfil</Label>
          <select
            id={`${idPrefix}-perfil`}
            value={value.profile}
            className={selectClass}
            onChange={(e) =>
              onChange({
                profile: e.target.value,
                scopes: value.scopes,
                modifiers: [],
                dimensions: [],
              })
            }
          >
            <option value="">Selecione...</option>
            {schema.profiles.map((p) => (
              <option key={p.key} value={p.key}>
                {profileLabel(p)}
              </option>
            ))}
          </select>
          {profile?.description ? (
            <p className="text-xs text-gk-muted">{profile.description}</p>
          ) : null}
        </div>
      )}

      {profile?.dimensions.map((dk) => {
        const def = schema.dimensions.find((d) => d.key === dk);
        if (!def) return null;
        const parentDef = def.dependsOn
          ? schema.dimensions.find((d) => d.key === def.dependsOn)
          : undefined;
        return (
          <DimensionField
            key={dk}
            id={`${idPrefix}-dim-${dk}`}
            tenantId={tenantId}
            dimension={def}
            multiple={profile.multiple?.includes(dk) ?? false}
            values={dims[dk] ?? []}
            parentEntityIds={def.dependsOn ? (dims[def.dependsOn] ?? []) : []}
            parentDimension={parentDef}
            onChange={(values) => {
              const next = { ...dims, [dk]: values };
              // Trocar o pai limpa os filhos que dependem dele.
              for (const d of schema.dimensions) if (d.dependsOn === dk) delete next[d.key];
              setDims(next);
            }}
          />
        );
      })}

      {profile && profile.dimensions.length < schema.dimensions.length ? (
        <p className="text-xs text-gk-muted">
          {schema.dimensions
            .filter((d) => !profile.dimensions.includes(d.key))
            .map((d) => `Todos os ${dimLabel(d)}`)
            .join(" · ")}
        </p>
      ) : null}

      <CheckList
        idPrefix={`${idPrefix}-mod`}
        items={modifierItems(schema, mods)}
        selected={value.modifiers}
        onToggle={(k) =>
          onChange({ ...value, modifiers: toggleModifier(mods, value.modifiers, k) })
        }
      />
      {profile ? (
        <CheckList
          idPrefix={`${idPrefix}-scope`}
          items={schema.scopes.map((s) => ({ key: s.key, label: itemLabel(s) }))}
          selected={value.scopes}
          onToggle={(k) => onChange({ ...value, scopes: toggle(value.scopes, k) })}
        />
      ) : null}
    </div>
  );
}

/** Formulário de um acesso num app com dimensões (ex.: empresa + área, departamentos). */
function GrantForm({
  idPrefix,
  tenantId,
  schema,
  initial,
  onCancel,
  onSave,
}: {
  idPrefix: string;
  tenantId: Id<"tenants">;
  schema: Schema;
  initial?: GrantLike;
  onCancel: () => void;
  onSave: (input: GrantInput, exclusive: boolean) => void;
}) {
  const [value, setValue] = useState<GrantValue>(() => ({
    profile: initial?.profile ?? "",
    scopes: initial?.scopes ?? [],
    modifiers: initial?.modifiers ?? [],
    dimensions: initial?.dimensions ?? [],
  }));
  const profile = schema.profiles.find((p) => p.key === value.profile);

  return (
    <div className="grid gap-3 rounded-md border border-white/10 bg-black/20 p-3">
      <GrantEditor
        idPrefix={idPrefix}
        tenantId={tenantId}
        schema={schema}
        value={value}
        onChange={setValue}
      />

      {profile && isExclusive(profile) ? (
        <p className="text-xs text-amber-300">
          Este perfil não convive com outro acesso neste app: substitui o que houver.
        </p>
      ) : null}

      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancelar
        </Button>
        <Button
          type="button"
          disabled={!isGrantReady(schema, value)}
          onClick={() =>
            profile &&
            onSave(
              {
                profile: value.profile,
                scopes: value.scopes,
                modifiers: value.modifiers,
                dimensions: value.dimensions.map((d) => ({
                  dimension: d.dimension,
                  entityId: d.entityId as Id<"entities">,
                })),
              },
              isExclusive(profile),
            )
          }
        >
          Salvar acesso
        </Button>
      </div>
    </div>
  );
}

/**
 * Um app no painel lateral: o acesso da pessoa (ou do convidado) ali, editável no lugar.
 * O formato sai do JSON do app: liga/desliga, níveis ou perfil + dimensões + modificadores.
 */
export function UserAppAccessCard({
  tenantId,
  app,
  scopedEntities,
  onSave,
  onSuspend,
  onReactivate,
  onReject,
}: {
  tenantId: Id<"tenants">;
  app: AppCardData;
  scopedEntities?: ScopedEntity[];
  onSave: (grants: GrantInput[]) => Promise<unknown>;
  onSuspend?: () => Promise<unknown>;
  onReactivate?: () => Promise<unknown>;
  onReject?: () => Promise<unknown>;
}) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<number | "new" | null>(null);
  const [confirmingRemoval, setConfirmingRemoval] = useState(false);

  const { client, schema, grants, access, suspended } = app;
  const idPrefix = `app-${client.clientId}`;

  async function run(fn: () => Promise<unknown>) {
    setSaving(true);
    setError(null);
    try {
      await fn();
      setEditing(null);
      setConfirmingRemoval(false);
    } catch (err) {
      setError(formatError(err));
    } finally {
      setSaving(false);
    }
  }
  const save = (next: GrantInput[]) => run(() => onSave(next));

  const status = suspended
    ? { text: "Suspenso", tone: "border-red-400/50 text-red-300" }
    : grants.length > 0
      ? { text: "Com acesso", tone: "border-gk-lime/40 text-gk-lime" }
      : access?.status === "pending"
        ? { text: "Pediu acesso", tone: "border-amber-400/50 text-amber-300" }
        : access?.status === "rejected"
          ? { text: "Recusado", tone: "border-red-400/40 text-red-300" }
          : { text: "Sem acesso", tone: "border-white/15 text-gk-muted" };

  const layout = schema ? layoutOf(schema) : null;
  const current = grants[0];
  const currentProfile = schema?.profiles.find((p) => p.key === current?.profile);

  return (
    <ScopedEntitiesContext.Provider value={scopedEntities ?? null}>
      <section
        aria-label={client.name}
        className="grid gap-3 rounded-lg border border-white/10 bg-white/[0.03] p-4"
      >
        <header className="flex flex-wrap items-center justify-between gap-2">
          <div className="grid">
            <span className="font-semibold text-gk-fg-strong">{client.name}</span>
            <code className="font-mono text-xs text-gk-muted">{client.clientId}</code>
          </div>
          <div className="flex items-center gap-2">
            {client.disabled ? <Chip>App desativado</Chip> : null}
            <span className={`rounded border px-2 py-0.5 font-mono text-xs ${status.tone}`}>
              {status.text}
            </span>
            {layout === "simple" && schema ? (
              <button
                type="button"
                role="switch"
                aria-checked={grants.length > 0}
                aria-label={`Acesso ao ${client.name}`}
                disabled={saving}
                onClick={() =>
                  void save(grants.length > 0 ? [] : [{ profile: schema.profiles[0]!.key }])
                }
                className={`relative h-6 w-11 rounded-full border transition-colors ${
                  grants.length > 0
                    ? "border-gk-accent bg-gk-accent/60"
                    : "border-white/20 bg-white/10"
                }`}
              >
                <span
                  className={`absolute top-0.5 h-4 w-4 rounded-full bg-white transition-all ${
                    grants.length > 0 ? "left-6" : "left-0.5"
                  }`}
                />
              </button>
            ) : null}
          </div>
        </header>

        {access?.status === "pending" && grants.length === 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-400/30 bg-amber-400/5 p-2 text-xs text-amber-200">
            <span>Pediu acesso. Conceda abaixo para aprovar.</span>
            {onReject ? (
              <Button
                type="button"
                variant="ghost"
                disabled={saving}
                onClick={() => void run(onReject)}
              >
                Recusar
              </Button>
            ) : null}
          </div>
        ) : null}

        {!schema ? (
          <p className="text-sm text-gk-muted">
            Este app ainda não tem perfis. Configure em Perfis e Permissões.
          </p>
        ) : layout === "levels" ? (
          <div className="grid gap-3">
            <div
              role="radiogroup"
              aria-label={`Nível no ${client.name}`}
              className="flex flex-wrap gap-2"
            >
              {[{ key: "", name: "Sem acesso", dimensions: [] } as Profile, ...schema.profiles].map(
                (p) => {
                  const checked = (current?.profile ?? "") === p.key;
                  return (
                    <label
                      key={p.key || "none"}
                      title={p.description}
                      className={`flex cursor-pointer items-center gap-2 rounded-md border px-3 py-1.5 text-sm ${
                        checked
                          ? "border-gk-accent bg-gk-accent/15 text-gk-fg-strong"
                          : "border-white/10"
                      }`}
                    >
                      <input
                        type="radio"
                        name={`${idPrefix}-nivel`}
                        checked={checked}
                        disabled={saving}
                        onChange={() => void save(p.key ? [{ profile: p.key }] : [])}
                        aria-label={profileLabel(p)}
                      />
                      {profileLabel(p)}
                    </label>
                  );
                },
              )}
            </div>
            {current && currentProfile ? (
              <>
                <CheckList
                  idPrefix={`${idPrefix}-mod`}
                  items={modifierItems(schema, allowedModifiers(schema, currentProfile))}
                  selected={current.modifiers}
                  onToggle={(k) =>
                    void save([
                      {
                        ...toInput(current),
                        modifiers: toggleModifier(
                          allowedModifiers(schema, currentProfile),
                          current.modifiers,
                          k,
                        ),
                      },
                    ])
                  }
                />
                <CheckList
                  idPrefix={`${idPrefix}-scope`}
                  items={schema.scopes.map((s) => ({ key: s.key, label: itemLabel(s) }))}
                  selected={current.scopes}
                  onToggle={(k) =>
                    void save([{ ...toInput(current), scopes: toggle(current.scopes, k) }])
                  }
                />
              </>
            ) : null}
          </div>
        ) : layout === "matrix" ? (
          <div className="grid gap-2">
            {grants.map((g, i) =>
              editing === i ? (
                <GrantForm
                  key={g._id ?? i}
                  idPrefix={`${idPrefix}-edit-${i}`}
                  tenantId={tenantId}
                  schema={schema}
                  initial={g}
                  onCancel={() => setEditing(null)}
                  onSave={(input, exclusive) =>
                    void save(
                      exclusive ? [input] : grants.map((x, j) => (j === i ? input : toInput(x))),
                    )
                  }
                />
              ) : (
                <div
                  key={g._id ?? i}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-white/10 p-2"
                >
                  <button
                    type="button"
                    className="flex flex-wrap items-center gap-1.5 text-left text-sm"
                    onClick={() => setEditing(i)}
                    title="Editar"
                  >
                    <span className="font-medium text-gk-fg-strong">
                      {profileLabel(
                        schema.profiles.find((x) => x.key === g.profile) ?? { key: g.profile },
                      )}
                    </span>
                    {schema.dimensions.map((d) => {
                      const values = g.dimensions.filter((x) => x.dimension === d.key);
                      if (values.length === 0)
                        return <Chip key={d.key}>{`Todos os ${dimLabel(d)}`}</Chip>;
                      return values.map((value) => (
                        <Chip key={`${d.key}-${value.entityId}`}>
                          <EntityName tenantId={tenantId} id={value.entityId} />
                        </Chip>
                      ));
                    })}
                    {g.modifiers.map((m) => {
                      const def = schema.modifiers.find((x) => x.key === m);
                      return <Chip key={m}>{def ? itemLabel(def) : m}</Chip>;
                    })}
                    {g.scopes.map((sc) => {
                      const def = schema.scopes.find((x) => x.key === sc);
                      return <Chip key={sc}>{def ? itemLabel(def) : sc}</Chip>;
                    })}
                  </button>
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={saving}
                    aria-label="Remover"
                    onClick={() => void save(grants.filter((_, j) => j !== i).map(toInput))}
                  >
                    <X className="h-3.5 w-3.5" />
                  </Button>
                </div>
              ),
            )}
            {editing === "new" ? (
              <GrantForm
                idPrefix={idPrefix}
                tenantId={tenantId}
                schema={schema}
                onCancel={() => setEditing(null)}
                onSave={(input, exclusive) =>
                  void save(exclusive ? [input] : [...grants.map(toInput), input])
                }
              />
            ) : (
              <Button
                type="button"
                variant="outline"
                className="justify-self-start"
                onClick={() => setEditing("new")}
              >
                <Plus className="mr-1 h-3.5 w-3.5" /> Adicionar acesso
              </Button>
            )}
          </div>
        ) : null}

        <div className="flex flex-wrap justify-end gap-2">
          {layout === "matrix" && grants.length > 1 ? (
            <Button
              type="button"
              variant="ghost"
              className="text-red-300"
              disabled={saving}
              onClick={() => (confirmingRemoval ? void save([]) : setConfirmingRemoval(true))}
            >
              {confirmingRemoval ? "Confirmar: tirar todo o acesso" : "Tirar acesso ao app"}
            </Button>
          ) : null}
          {suspended && onReactivate ? (
            <Button
              type="button"
              variant="outline"
              disabled={saving}
              onClick={() => void run(onReactivate)}
            >
              Reativar
            </Button>
          ) : null}
          {!suspended && grants.length > 0 && onSuspend ? (
            <Button
              type="button"
              variant="ghost"
              disabled={saving}
              onClick={() => void run(onSuspend)}
            >
              Suspender
            </Button>
          ) : null}
        </div>

        {error ? <p className="text-xs text-red-300">{error}</p> : null}
      </section>
    </ScopedEntitiesContext.Provider>
  );
}
