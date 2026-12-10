import { Button, HudPanel, Input } from "@gatekey/ui";
import { useMutation, useQuery } from "convex/react";
import { ExternalLink, GitBranch, GripVertical, Plus } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Link } from "react-router";
import { api, type Doc, type Id } from "../../lib/convexApi";
import { useAdminContext } from "./AdminContext";
import { formatError } from "./adminUtils";
import { slugifyKey } from "./accessSchemaBuilder";

function EntityTypeRow({
  tenantId,
  entityType,
  alreadyUsed,
  onAddDimension,
}: {
  tenantId: Id<"tenants">;
  entityType: Doc<"entityTypes">;
  alreadyUsed: boolean;
  onAddDimension: (et: { key: string; name: string }) => void;
}) {
  const items = useQuery(api.admin.entities.listByType, {
    tenantId,
    type: entityType.key,
  });
  const count = items?.length ?? 0;

  return (
    <div
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData(
          "application/gatekey-block",
          JSON.stringify({ kind: "entityType", key: entityType.key, name: entityType.name }),
        );
      }}
      className="flex items-center justify-between gap-2 rounded-lg border border-white/10 bg-black/25 px-3 py-2 text-xs transition-colors hover:border-cyan-400/40"
    >
      <div className="flex min-w-0 items-center gap-2">
        <GripVertical className="h-3.5 w-3.5 shrink-0 cursor-grab text-gk-muted" />
        <div className="min-w-0">
          <p className="truncate font-medium text-gk-fg-strong">
            {entityType.name} · {count} {count === 1 ? "item" : "itens"}
          </p>
          <p className="truncate font-mono text-[10px] text-gk-muted">{entityType.key}</p>
        </div>
      </div>
      <Button
        type="button"
        variant={alreadyUsed ? "ghost" : "outline"}
        size="sm"
        onClick={() => onAddDimension({ key: entityType.key, name: entityType.name })}
      >
        <Plus className="mr-1 h-3 w-3" />
        {alreadyUsed ? "Usar novamente" : "Usar como dimensão"}
      </Button>
    </div>
  );
}

export function EntityTypesCatalog({
  tenantId,
  entityTypes,
  usedEntityTypes,
  onAddDimension,
}: {
  tenantId: Id<"tenants">;
  entityTypes: Doc<"entityTypes">[];
  usedEntityTypes: Set<string>;
  onAddDimension: (et: { key: string; name: string }) => void;
}) {
  const { notify } = useAdminContext();
  const createType = useMutation(api.admin.entities.createType);

  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [key, setKey] = useState("");
  const [keyEdited, setKeyEdited] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    const finalKey = (key || slugifyKey(name)).trim();
    if (!finalKey || !name.trim()) return;
    setSubmitting(true);
    setError(null);
    try {
      await createType({ tenantId, key: finalKey, name: name.trim() });
      notify("Tipo de entidade criado", `${name.trim()} (${finalKey})`);
      setName("");
      setKey("");
      setKeyEdited(false);
      setCreating(false);
    } catch (err) {
      setError(formatError(err));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <HudPanel className="grid gap-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <GitBranch className="h-4 w-4 text-cyan-300" />
          <div>
            <h2 className="text-sm font-semibold text-gk-fg-strong">
              Entidades disponíveis no tenant
            </h2>
            <p className="text-xs text-gk-muted">
              Arraste um tipo para Dimensões (ou clique em usar) para filtrar acessos por ele.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setCreating((v) => !v)}
          >
            <Plus className="mr-1 h-3.5 w-3.5" />
            Novo tipo de entidade
          </Button>
          <Link
            to="/admin/entities"
            className="inline-flex items-center gap-1 rounded-md border border-white/10 px-2.5 py-1.5 text-xs text-gk-muted transition-colors hover:border-white/25 hover:text-gk-fg-strong"
          >
            Gerenciar itens em Entidades
            <ExternalLink className="h-3 w-3" />
          </Link>
        </div>
      </div>

      {creating ? (
        <form
          onSubmit={(e) => void handleCreate(e)}
          className="grid gap-2 rounded-lg border border-cyan-400/25 bg-cyan-500/5 p-3 sm:grid-cols-[1fr_1fr_auto]"
        >
          <Input
            placeholder="Nome (ex: Regional)"
            value={name}
            required
            onChange={(e) => {
              const nextName = e.target.value;
              setName(nextName);
              if (!keyEdited) setKey(slugifyKey(nextName));
            }}
          />
          <Input
            placeholder="chave (ex: regional)"
            value={key}
            required
            onChange={(e) => {
              setKey(e.target.value);
              setKeyEdited(true);
            }}
          />
          <Button type="submit" size="sm" disabled={submitting}>
            {submitting ? "Criando..." : "Criar tipo"}
          </Button>
          {error ? (
            <p role="alert" className="text-xs text-red-300 sm:col-span-3">
              {error}
            </p>
          ) : null}
        </form>
      ) : null}

      {entityTypes.length === 0 ? (
        <p className="rounded-lg border border-dashed border-white/10 p-3 text-xs text-gk-muted">
          Nenhum tipo de entidade cadastrado neste tenant. Se este app usa acesso simples ou níveis
          globais, você não precisa de entidades.
        </p>
      ) : (
        <div className="grid gap-2 sm:grid-cols-2">
          {entityTypes.map((et) => (
            <EntityTypeRow
              key={et._id}
              tenantId={tenantId}
              entityType={et}
              alreadyUsed={usedEntityTypes.has(et.key)}
              onAddDimension={onAddDimension}
            />
          ))}
        </div>
      )}
    </HudPanel>
  );
}
