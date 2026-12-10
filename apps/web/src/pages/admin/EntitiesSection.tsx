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
import { useMutation, useQuery } from "convex/react";
import { Plus, Search } from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";
import { api, type Id } from "../../lib/convexApi";
import { slugifyKey } from "./accessSchemaBuilder";
import { useAdminContext } from "./AdminContext";
import { formatError } from "./adminUtils";
import {
  buildEntityIndex,
  buildParentFilters,
  collectDescendantIds,
  filterEntities,
  type EntityDoc,
  type ParentFilterValue,
} from "./entityTree";
import { EntityTreeRow } from "./EntityTreeRow";
import { ParentEntitySelect } from "./ParentEntitySelect";

export function EntitiesSection() {
  const { selectedTenantId, notify } = useAdminContext();
  const types = useQuery(
    api.admin.entities.listTypes,
    selectedTenantId ? { tenantId: selectedTenantId } : "skip",
  );
  const allEntities = useQuery(
    api.admin.entities.listAll,
    selectedTenantId ? { tenantId: selectedTenantId } : "skip",
  );

  const createType = useMutation(api.admin.entities.createType);
  const createEntity = useMutation(api.admin.entities.create);
  const updateEntity = useMutation(api.admin.entities.update);
  const removeEntity = useMutation(api.admin.entities.remove);

  const [activeType, setActiveType] = useState<string>("");
  const [typeName, setTypeName] = useState("");
  const [typeKey, setTypeKey] = useState("");
  const [typeKeyEdited, setTypeKeyEdited] = useState(false);
  const [entityName, setEntityName] = useState("");
  const [externalId, setExternalId] = useState("");
  const [parentId, setParentId] = useState("");

  const [parentFilter, setParentFilter] = useState<ParentFilterValue>("all");
  const [search, setSearch] = useState("");

  const [editing, setEditing] = useState<EntityDoc | null>(null);
  const [editName, setEditName] = useState("");
  const [editExternalId, setEditExternalId] = useState("");
  const [editParentId, setEditParentId] = useState("");

  const [deleting, setDeleting] = useState<EntityDoc | null>(null);
  const [error, setError] = useState<string | null>(null);

  const effectiveType = types?.some((t) => t.key === activeType)
    ? activeType
    : (types?.[0]?.key ?? "");

  const entityList = useMemo(() => allEntities ?? [], [allEntities]);
  const typeList = useMemo(() => types ?? [], [types]);
  const index = useMemo(() => buildEntityIndex(entityList, typeList), [entityList, typeList]);

  const entitiesOfType = useMemo(
    () => entityList.filter((e) => e.type === effectiveType),
    [entityList, effectiveType],
  );

  const parentSummary = useMemo(
    () => buildParentFilters(entitiesOfType, index),
    [entitiesOfType, index],
  );

  const activeParentFilter: ParentFilterValue =
    parentFilter !== "all" &&
    parentFilter !== "none" &&
    parentFilter !== "with_parent" &&
    !parentSummary.parents.some((p) => p.parent._id === parentFilter)
      ? "all"
      : parentFilter;

  const filteredEntities = useMemo(
    () => filterEntities(entitiesOfType, activeParentFilter, search),
    [entitiesOfType, activeParentFilter, search],
  );

  const editExcludedIds = useMemo(
    () => (editing ? collectDescendantIds(editing._id, index.childrenByParent) : undefined),
    [editing, index.childrenByParent],
  );

  function selectType(key: string) {
    setActiveType(key);
    setParentFilter("all");
    setSearch("");
  }

  async function handleCreateType(e: FormEvent) {
    e.preventDefault();
    if (!selectedTenantId) return;
    const finalKey = (typeKey || slugifyKey(typeName)).trim();
    if (!finalKey || !typeName.trim()) return;
    setError(null);
    try {
      await createType({
        tenantId: selectedTenantId,
        key: finalKey,
        name: typeName.trim(),
      });
      selectType(finalKey);
      setTypeKey("");
      setTypeName("");
      setTypeKeyEdited(false);
      notify("Tipo de entidade criado");
    } catch (err) {
      setError(formatError(err));
    }
  }

  async function handleCreateEntity(e: FormEvent) {
    e.preventDefault();
    if (!selectedTenantId || !effectiveType) return;
    setError(null);
    try {
      await createEntity({
        tenantId: selectedTenantId,
        type: effectiveType,
        name: entityName.trim(),
        ...(externalId.trim() ? { externalId: externalId.trim() } : {}),
        ...(parentId ? { parentId: parentId as Id<"entities"> } : {}),
      });
      setEntityName("");
      setExternalId("");
      setParentId("");
      notify("Entidade criada");
    } catch (err) {
      setError(formatError(err));
    }
  }

  async function handleCreateChild(input: {
    parentId: Id<"entities">;
    type: string;
    name: string;
    externalId?: string;
  }) {
    if (!selectedTenantId) return;
    setError(null);
    try {
      await createEntity({
        tenantId: selectedTenantId,
        type: input.type,
        name: input.name,
        parentId: input.parentId,
        ...(input.externalId ? { externalId: input.externalId } : {}),
      });
      notify("Entidade criada");
    } catch (err) {
      setError(formatError(err));
      throw err;
    }
  }

  function openEdit(ent: EntityDoc) {
    setError(null);
    setEditing(ent);
    setEditName(ent.name);
    setEditExternalId(ent.externalId ?? "");
    setEditParentId(ent.parentId ?? "");
  }

  async function handleSaveEdit(e: FormEvent) {
    e.preventDefault();
    if (!selectedTenantId || !editing) return;
    setError(null);
    try {
      await updateEntity({
        tenantId: selectedTenantId,
        entityId: editing._id,
        name: editName.trim(),
        externalId: editExternalId.trim() ? editExternalId.trim() : null,
        parentId: editParentId ? (editParentId as Id<"entities">) : null,
      });
      setEditing(null);
      notify("Entidade atualizada");
    } catch (err) {
      setError(formatError(err));
    }
  }

  async function handleConfirmDelete() {
    if (!selectedTenantId || !deleting) return;
    setError(null);
    try {
      await removeEntity({ tenantId: selectedTenantId, entityId: deleting._id });
      setDeleting(null);
      notify("Entidade removida");
    } catch (err) {
      setError(formatError(err));
    }
  }

  const hasParents = parentSummary.withParentCount > 0;
  const multipleParentTypes = new Set(parentSummary.parents.map((p) => p.parent.type)).size > 1;

  return (
    <div className="grid gap-6">
      <SectionTitle>Entidades</SectionTitle>

      {error ? (
        <p
          role="alert"
          className="rounded border border-red-500/40 bg-red-500/10 p-3 text-xs text-red-300"
        >
          {error}
        </p>
      ) : null}

      <div className="grid gap-6 md:grid-cols-2">
        <HudPanel className="grid gap-4 p-4">
          <h2 className="font-semibold text-gk-fg-strong">Tipos de entidade</h2>
          <form onSubmit={handleCreateType} className="flex flex-wrap gap-2">
            <Input
              placeholder="Nome (ex: Loja)"
              required
              value={typeName}
              onChange={(e) => {
                const nextName = e.target.value;
                setTypeName(nextName);
                if (!typeKeyEdited) setTypeKey(slugifyKey(nextName));
              }}
              className="flex-1"
            />
            <Input
              placeholder="chave (ex: loja)"
              required
              value={typeKey}
              onChange={(e) => {
                setTypeKey(e.target.value);
                setTypeKeyEdited(true);
              }}
              className="flex-1"
            />
            <Button type="submit" size="sm" disabled={!selectedTenantId}>
              <Plus className="mr-1 h-3.5 w-3.5" />
              Criar
            </Button>
          </form>

          <div className="flex flex-wrap gap-2">
            {typeList.map((t) => (
              <Button
                key={t._id}
                type="button"
                size="sm"
                variant={effectiveType === t.key ? "primary" : "outline"}
                onClick={() => selectType(t.key)}
              >
                {t.name} ({t.key})
              </Button>
            ))}
          </div>
        </HudPanel>

        <HudPanel className="grid gap-4 p-4">
          <h2 className="font-semibold text-gk-fg-strong">
            Nova entidade {effectiveType ? `(${effectiveType})` : ""}
          </h2>
          <form onSubmit={handleCreateEntity} className="grid gap-3">
            <div className="grid gap-2 sm:grid-cols-2">
              <div className="grid gap-1.5">
                <Label htmlFor="entity-name">Nome</Label>
                <Input
                  id="entity-name"
                  required
                  value={entityName}
                  onChange={(e) => setEntityName(e.target.value)}
                />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="entity-ext">externalId (opcional)</Label>
                <Input
                  id="entity-ext"
                  value={externalId}
                  onChange={(e) => setExternalId(e.target.value)}
                />
              </div>
            </div>
            <ParentEntitySelect
              id="entity-parent"
              value={parentId}
              onChange={setParentId}
              entities={entityList}
              types={typeList}
              disabled={!effectiveType}
            />
            <Button type="submit" size="sm" disabled={!effectiveType}>
              <Plus className="mr-1 h-3.5 w-3.5" />
              Adicionar entidade
            </Button>
          </form>
        </HudPanel>
      </div>

      {effectiveType ? (
        <HudPanel className="grid gap-4 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="font-mono text-xs uppercase tracking-wider text-gk-muted">
              Entidades de {index.typeNameByKey.get(effectiveType) ?? effectiveType} (
              {filteredEntities.length}
              {filteredEntities.length !== entitiesOfType.length
                ? ` de ${entitiesOfType.length}`
                : ""}
              )
            </h3>
            {entitiesOfType.length > 0 ? (
              <div className="relative w-full sm:w-64">
                <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-gk-muted" />
                <Input
                  aria-label="Buscar entidade"
                  placeholder="Buscar por nome ou externalId..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="h-8 pl-8 text-xs"
                />
              </div>
            ) : null}
          </div>

          {hasParents ? (
            <div
              className="flex flex-wrap items-center gap-1.5"
              role="group"
              aria-label="Filtrar por entidade pai"
            >
              <Button
                type="button"
                size="sm"
                variant={activeParentFilter === "all" ? "primary" : "outline"}
                onClick={() => setParentFilter("all")}
                className="h-7 px-2.5 text-xs"
              >
                Todos ({parentSummary.total})
              </Button>
              {parentSummary.withoutParentCount > 0 ? (
                <Button
                  type="button"
                  size="sm"
                  variant={activeParentFilter === "none" ? "primary" : "outline"}
                  onClick={() => setParentFilter("none")}
                  className="h-7 px-2.5 text-xs"
                >
                  Sem pai ({parentSummary.withoutParentCount})
                </Button>
              ) : null}
              <Button
                type="button"
                size="sm"
                variant={activeParentFilter === "with_parent" ? "primary" : "outline"}
                onClick={() => setParentFilter("with_parent")}
                className="h-7 px-2.5 text-xs"
              >
                Com pai ({parentSummary.withParentCount})
              </Button>
              {parentSummary.parents.map(({ parent, typeName: pTypeName, count }) => (
                <Button
                  key={parent._id}
                  type="button"
                  size="sm"
                  variant={activeParentFilter === parent._id ? "primary" : "outline"}
                  onClick={() => setParentFilter(parent._id)}
                  className="h-7 px-2.5 text-xs"
                >
                  {multipleParentTypes ? `${pTypeName}: ` : ""}
                  {parent.name} ({count})
                </Button>
              ))}
            </div>
          ) : null}

          {filteredEntities.length === 0 ? (
            <p className="text-sm text-gk-muted">
              {entitiesOfType.length === 0
                ? "Nenhuma entidade cadastrada."
                : "Nenhuma entidade encontrada com os filtros atuais."}
            </p>
          ) : (
            <div className="grid gap-2">
              {filteredEntities.map((ent) => (
                <EntityTreeRow
                  key={ent._id}
                  entity={ent}
                  index={index}
                  types={typeList}
                  showParentBadge
                  onCreateChild={handleCreateChild}
                  onEdit={openEdit}
                  onDelete={(target) => {
                    setError(null);
                    setDeleting(target);
                  }}
                />
              ))}
            </div>
          )}
        </HudPanel>
      ) : null}

      <Dialog open={editing !== null} onOpenChange={(open) => !open && setEditing(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Editar {editing?.name}</DialogTitle>
            <DialogDescription>
              Atualize nome, externalId ou a entidade pai vinculada.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSaveEdit} className="grid gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor="edit-entity-name">Nome</Label>
              <Input
                id="edit-entity-name"
                required
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="edit-entity-ext">externalId (opcional)</Label>
              <Input
                id="edit-entity-ext"
                value={editExternalId}
                onChange={(e) => setEditExternalId(e.target.value)}
              />
            </div>
            <ParentEntitySelect
              id="edit-entity-parent"
              value={editParentId}
              onChange={setEditParentId}
              entities={entityList}
              types={typeList}
              excludeIds={editExcludedIds}
            />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setEditing(null)}>
                Cancelar
              </Button>
              <Button type="submit">Salvar</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={deleting !== null} onOpenChange={(open) => !open && setDeleting(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Excluir {deleting?.name}?</DialogTitle>
            <DialogDescription>
              A exclusão só é permitida se a entidade não tiver filhos nem grants/convites
              vinculados.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setDeleting(null)}>
              Cancelar
            </Button>
            <Button type="button" variant="destructive" onClick={handleConfirmDelete}>
              Confirmar exclusão
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
