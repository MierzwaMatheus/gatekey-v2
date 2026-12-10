import { Input, Label } from "@gatekey/ui";
import { useMemo, useState } from "react";
import type { EntityDoc, EntityTypeDoc } from "./entityTree";

interface ParentEntitySelectProps {
  id: string;
  label?: string;
  value: string;
  onChange: (parentId: string) => void;
  entities: readonly EntityDoc[];
  types: readonly EntityTypeDoc[];
  excludeIds?: ReadonlySet<string>;
  disabled?: boolean;
}

/**
 * Seletor de entidade pai agrupado por tipo, com filtro rápido por tipo/nome
 * para evitar digitação manual de IDs.
 */
export function ParentEntitySelect({
  id,
  label = "Entidade pai (opcional)",
  value,
  onChange,
  entities,
  types,
  excludeIds,
  disabled,
}: ParentEntitySelectProps) {
  const [typeFilter, setTypeFilter] = useState<string>("");
  const [search, setSearch] = useState("");

  const available = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return entities.filter((e) => {
      if (excludeIds?.has(e._id)) return false;
      if (typeFilter && e.type !== typeFilter) return false;
      if (!needle) return true;
      return (
        e.name.toLowerCase().includes(needle) ||
        (e.externalId?.toLowerCase().includes(needle) ?? false)
      );
    });
  }, [entities, excludeIds, search, typeFilter]);

  const grouped = useMemo(() => {
    const byType = new Map<string, EntityDoc[]>();
    for (const ent of available) {
      const list = byType.get(ent.type) ?? [];
      list.push(ent);
      byType.set(ent.type, list);
    }
    const result: Array<{ key: string; name: string; items: EntityDoc[] }> = [];
    for (const t of types) {
      const items = byType.get(t.key);
      if (items && items.length > 0) {
        result.push({
          key: t.key,
          name: t.name,
          items: [...items].sort((a, b) => a.name.localeCompare(b.name, "pt-BR")),
        });
      }
    }
    return result;
  }, [available, types]);

  const showQuickFilters = entities.length > 6;

  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      {showQuickFilters ? (
        <div className="grid grid-cols-2 gap-2">
          <select
            aria-label="Filtrar tipo do pai"
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            disabled={disabled}
            className="h-8 rounded-md border border-white/15 bg-gk-surface px-2 text-xs text-gk-fg"
          >
            <option value="">Todos os tipos</option>
            {types.map((t) => (
              <option key={t.key} value={t.key}>
                {t.name}
              </option>
            ))}
          </select>
          <Input
            aria-label="Buscar pai por nome"
            placeholder="Filtrar pai..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            disabled={disabled}
            className="h-8 text-xs"
          />
        </div>
      ) : null}
      <select
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        disabled={disabled}
        className="h-10 rounded-md border border-white/15 bg-gk-surface px-3 text-sm text-gk-fg-strong"
      >
        <option value="">(Sem pai)</option>
        {grouped.map((group) => (
          <optgroup key={group.key} label={group.name}>
            {group.items.map((ent) => (
              <option key={ent._id} value={ent._id}>
                {ent.name}
                {ent.externalId ? ` (${ent.externalId})` : ""}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
    </div>
  );
}
