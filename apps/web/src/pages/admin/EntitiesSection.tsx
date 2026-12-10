import { Button, HudPanel, Input, Label, SectionTitle } from "@gatekey/ui";
import { useMutation, useQuery } from "convex/react";
import { Plus } from "lucide-react";
import { useState, type FormEvent } from "react";
import { api, type Id } from "../../lib/convexApi";
import { useAdminContext } from "./AdminContext";
import { formatError } from "./adminUtils";

export function EntitiesSection() {
  const { selectedTenantId, notify } = useAdminContext();
  const types = useQuery(
    api.admin.entities.listTypes,
    selectedTenantId ? { tenantId: selectedTenantId } : "skip",
  );
  const createType = useMutation(api.admin.entities.createType);
  const createEntity = useMutation(api.admin.entities.create);

  const [activeType, setActiveType] = useState<string>("");
  const [typeKey, setTypeKey] = useState("");
  const [typeName, setTypeName] = useState("");
  const [entityName, setEntityName] = useState("");
  const [externalId, setExternalId] = useState("");
  const [parentId, setParentId] = useState("");
  const [error, setError] = useState<string | null>(null);

  const effectiveType = types?.some((t) => t.key === activeType)
    ? activeType
    : (types?.[0]?.key ?? "");

  const entities = useQuery(
    api.admin.entities.listByType,
    selectedTenantId && effectiveType
      ? { tenantId: selectedTenantId, type: effectiveType }
      : "skip",
  );

  async function handleCreateType(e: FormEvent) {
    e.preventDefault();
    if (!selectedTenantId) return;
    setError(null);
    try {
      await createType({
        tenantId: selectedTenantId,
        key: typeKey.trim(),
        name: typeName.trim(),
      });
      setActiveType(typeKey.trim());
      setTypeKey("");
      setTypeName("");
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
              placeholder="key (ex: loja)"
              required
              value={typeKey}
              onChange={(e) => setTypeKey(e.target.value)}
              className="flex-1"
            />
            <Input
              placeholder="Nome (ex: Loja)"
              required
              value={typeName}
              onChange={(e) => setTypeName(e.target.value)}
              className="flex-1"
            />
            <Button type="submit" size="sm" disabled={!selectedTenantId}>
              <Plus className="mr-1 h-3.5 w-3.5" />
              Criar
            </Button>
          </form>

          <div className="flex flex-wrap gap-2">
            {(types ?? []).map((t) => (
              <Button
                key={t._id}
                type="button"
                size="sm"
                variant={effectiveType === t.key ? "primary" : "outline"}
                onClick={() => setActiveType(t.key)}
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
            <div className="grid gap-1">
              <Label htmlFor="entity-name">Nome</Label>
              <Input
                id="entity-name"
                required
                value={entityName}
                onChange={(e) => setEntityName(e.target.value)}
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div className="grid gap-1">
                <Label htmlFor="entity-ext">externalId (opcional)</Label>
                <Input
                  id="entity-ext"
                  value={externalId}
                  onChange={(e) => setExternalId(e.target.value)}
                />
              </div>
              <div className="grid gap-1">
                <Label htmlFor="entity-parent">Parent ID (opcional)</Label>
                <Input
                  id="entity-parent"
                  placeholder="id de outra entidade"
                  value={parentId}
                  onChange={(e) => setParentId(e.target.value)}
                />
              </div>
            </div>
            <Button type="submit" size="sm" disabled={!effectiveType}>
              <Plus className="mr-1 h-3.5 w-3.5" />
              Adicionar entidade
            </Button>
          </form>
        </HudPanel>
      </div>

      {effectiveType ? (
        <HudPanel className="grid gap-2 p-4">
          <h3 className="font-mono text-xs uppercase tracking-wider text-gk-muted">
            Entidades de {effectiveType}
          </h3>
          {(entities ?? []).length === 0 ? (
            <p className="text-sm text-gk-muted">Nenhuma entidade cadastrada.</p>
          ) : (
            <div className="grid gap-2">
              {(entities ?? []).map((ent) => (
                <div
                  key={ent._id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded border border-white/10 px-3 py-2 text-sm"
                >
                  <div>
                    <span className="font-medium text-gk-fg-strong">{ent.name}</span>
                    {ent.externalId ? (
                      <span className="ml-2 font-mono text-xs text-gk-muted">
                        ext: {ent.externalId}
                      </span>
                    ) : null}
                  </div>
                  <code className="font-mono text-xs text-gk-muted">{ent._id}</code>
                </div>
              ))}
            </div>
          )}
        </HudPanel>
      ) : null}
    </div>
  );
}
