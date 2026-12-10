import { Button, Input, Label } from "@gatekey/ui";
import { ChevronDown, ChevronRight, Pencil, Plus, Trash2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import {
  groupChildrenByType,
  suggestChildType,
  type EntityDoc,
  type EntityIndex,
  type EntityTypeDoc,
} from "./entityTree";

interface EntityTreeRowProps {
  entity: EntityDoc;
  index: EntityIndex;
  types: readonly EntityTypeDoc[];
  depth?: number;
  showParentBadge?: boolean;
  onCreateChild: (input: {
    parentId: EntityDoc["_id"];
    type: string;
    name: string;
    externalId?: string;
  }) => Promise<void>;
  onEdit: (entity: EntityDoc) => void;
  onDelete: (entity: EntityDoc) => void;
}

export function EntityTreeRow({
  entity,
  index,
  types,
  depth = 0,
  showParentBadge = false,
  onCreateChild,
  onEdit,
  onDelete,
}: EntityTreeRowProps) {
  const [expanded, setExpanded] = useState(false);
  const [creatingInline, setCreatingInline] = useState(false);
  const [childType, setChildType] = useState(() =>
    suggestChildType(entity._id, entity.type, index.childrenByParent, types),
  );
  const [childName, setChildName] = useState("");
  const [childExternalId, setChildExternalId] = useState("");
  const [busy, setBusy] = useState(false);

  const children = index.childrenByParent.get(entity._id) ?? [];
  const childGroups = groupChildrenByType(children, types);
  const parent = entity.parentId ? index.byId.get(entity.parentId) : undefined;
  const parentTypeName = parent ? (index.typeNameByKey.get(parent.type) ?? parent.type) : undefined;

  function openInlineCreate() {
    setChildType(suggestChildType(entity._id, entity.type, index.childrenByParent, types));
    setExpanded(true);
    setCreatingInline(true);
  }

  async function handleInlineSubmit(e: FormEvent) {
    e.preventDefault();
    if (!childName.trim() || !childType) return;
    setBusy(true);
    try {
      await onCreateChild({
        parentId: entity._id,
        type: childType,
        name: childName.trim(),
        ...(childExternalId.trim() ? { externalId: childExternalId.trim() } : {}),
      });
      setChildName("");
      setChildExternalId("");
    } finally {
      setBusy(false);
    }
  }

  const childCountLabel = children.length === 1 ? "1 filho" : `${children.length} filhos`;

  return (
    <div
      data-testid={`entity-row-${entity._id}`}
      className="rounded border border-white/10 bg-gk-surface/40"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            aria-label={expanded ? `Recolher ${entity.name}` : `Expandir ${entity.name}`}
            aria-expanded={expanded}
            onClick={() => setExpanded((v) => !v)}
            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs text-gk-muted hover:bg-white/10 hover:text-gk-fg-strong"
          >
            {expanded ? (
              <ChevronDown className="h-3.5 w-3.5" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5" />
            )}
            <span>{childCountLabel}</span>
          </button>

          <span className="font-medium text-gk-fg-strong">{entity.name}</span>

          {entity.externalId ? (
            <span className="font-mono text-xs text-gk-muted">ext: {entity.externalId}</span>
          ) : null}

          {showParentBadge && parent ? (
            <span className="rounded bg-white/10 px-2 py-0.5 text-xs text-gk-fg">
              pai: {parent.name}
              {parentTypeName ? ` (${parentTypeName})` : ""}
            </span>
          ) : null}
        </div>

        <div className="flex items-center gap-1">
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={openInlineCreate}
            aria-label={`Nova entidade aqui em ${entity.name}`}
            className="h-7 px-2 text-xs"
          >
            <Plus className="mr-1 h-3 w-3" />
            Nova entidade aqui
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => onEdit(entity)}
            aria-label={`Editar ${entity.name}`}
            className="h-7 px-2"
          >
            <Pencil className="h-3.5 w-3.5" />
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => onDelete(entity)}
            aria-label={`Excluir ${entity.name}`}
            className="h-7 px-2 text-red-300 hover:text-red-200"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>

      {expanded ? (
        <div className="grid gap-3 border-t border-white/10 bg-black/15 px-3 py-3 pl-6">
          {childGroups.length === 0 && !creatingInline ? (
            <p className="text-xs text-gk-muted">Nenhuma entidade dentro de {entity.name}.</p>
          ) : null}

          {childGroups.map((group) => (
            <div key={group.typeKey} className="grid gap-1.5">
              <div className="font-mono text-[11px] uppercase tracking-wider text-gk-muted">
                {group.typeName} ({group.items.length})
              </div>
              <div className="grid gap-1.5">
                {group.items.map((child) => (
                  <EntityTreeRow
                    key={child._id}
                    entity={child}
                    index={index}
                    types={types}
                    depth={depth + 1}
                    onCreateChild={onCreateChild}
                    onEdit={onEdit}
                    onDelete={onDelete}
                  />
                ))}
              </div>
            </div>
          ))}

          {creatingInline ? (
            <form
              data-testid={`inline-create-${entity._id}`}
              onSubmit={handleInlineSubmit}
              className="grid gap-2 rounded border border-white/15 bg-gk-surface/70 p-3"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-gk-fg-strong">
                  Dentro de {entity.name}
                </span>
                <button
                  type="button"
                  onClick={() => setCreatingInline(false)}
                  className="text-xs text-gk-muted hover:text-gk-fg-strong"
                >
                  Fechar
                </button>
              </div>
              <div className="grid gap-2 sm:grid-cols-3">
                <div className="grid gap-1">
                  <Label htmlFor={`inline-type-${entity._id}`}>Tipo</Label>
                  <select
                    id={`inline-type-${entity._id}`}
                    value={childType}
                    onChange={(e) => setChildType(e.target.value)}
                    className="h-9 rounded-md border border-white/15 bg-gk-surface px-2.5 text-sm text-gk-fg-strong"
                  >
                    {types.map((t) => (
                      <option key={t.key} value={t.key}>
                        {t.name} ({t.key})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="grid gap-1">
                  <Label htmlFor={`inline-name-${entity._id}`}>Nome</Label>
                  <Input
                    id={`inline-name-${entity._id}`}
                    required
                    value={childName}
                    onChange={(e) => setChildName(e.target.value)}
                    placeholder="Nome da entidade"
                    className="h-9"
                  />
                </div>
                <div className="grid gap-1">
                  <Label htmlFor={`inline-ext-${entity._id}`}>externalId (opcional)</Label>
                  <Input
                    id={`inline-ext-${entity._id}`}
                    value={childExternalId}
                    onChange={(e) => setChildExternalId(e.target.value)}
                    placeholder="ex: inbot/marketing"
                    className="h-9"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2">
                <Button type="submit" size="sm" disabled={busy || !childType}>
                  <Plus className="mr-1 h-3.5 w-3.5" />
                  Adicionar
                </Button>
              </div>
            </form>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
