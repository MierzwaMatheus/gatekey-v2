import { Label } from "@gatekey/ui";
import { useQuery } from "convex/react";
import { api, type Doc, type Id } from "../../lib/convexApi";
import {
  dimensionCandidates,
  dimensionTypeKeys,
  profileAcceptsPermission,
  schemaPermissions,
  togglePermission,
} from "./accessSchemaBuilder";

export type GrantDraft = {
  profile: string;
  permissions: string[];
  dimensions: { dimension: string; entityId: string }[];
};

type Props = {
  tenantId: Id<"tenants">;
  schema: Doc<"accessSchemas">;
  value: GrantDraft;
  onChange: (next: GrantDraft) => void;
};

function DimensionEntitySelect({
  tenantId,
  dimension,
  selectedEntityId,
  onSelect,
}: {
  tenantId: Id<"tenants">;
  dimension: Doc<"accessSchemas">["dimensions"][number];
  selectedEntityId: string;
  onSelect: (entityId: string) => void;
}) {
  const all = useQuery(api.admin.entities.listAll, { tenantId });
  const entities = dimensionCandidates(dimension, all ?? []);
  const types = dimensionTypeKeys(dimension);

  return (
    <div className="grid gap-1.5">
      <Label htmlFor={`dim-${dimension.key}`}>
        Dimensão: {dimension.name ?? dimension.key} ({types.join(" ou ")})
      </Label>
      <select
        id={`dim-${dimension.key}`}
        value={selectedEntityId}
        onChange={(e) => onSelect(e.target.value)}
        required
        className="h-10 rounded-md border border-white/15 bg-gk-surface px-3 text-sm text-gk-fg-strong focus:border-gk-accent focus:outline-none"
      >
        <option value="">Selecione...</option>
        {entities.map((ent) => (
          <option key={ent._id} value={ent._id}>
            {types.length > 1 ? `${ent.type} · ` : ""}
            {ent.name}
            {ent.externalId ? ` (${ent.externalId})` : ""}
          </option>
        ))}
      </select>
    </div>
  );
}

export function GrantFormFields({ tenantId, schema, value, onChange }: Props) {
  const selectedProfile = schema.profiles.find((p) => p.key === value.profile);
  const requiredDims = selectedProfile?.dimensions ?? [];
  const allPermissions = schemaPermissions(schema);
  const allowedPermissions = selectedProfile
    ? allPermissions.filter((p) => profileAcceptsPermission(selectedProfile, p.key))
    : allPermissions;

  return (
    <div className="grid gap-4">
      <div className="grid gap-1.5">
        <Label htmlFor="grant-profile">Perfil</Label>
        <select
          id="grant-profile"
          value={value.profile}
          onChange={(e) => {
            const nextProfile = e.target.value;
            const prof = schema.profiles.find((p) => p.key === nextProfile);
            const allowedDims = new Set(prof?.dimensions ?? []);
            onChange({
              ...value,
              profile: nextProfile,
              permissions: [...(prof?.defaultPermissions ?? [])],
              dimensions: value.dimensions.filter((d) => allowedDims.has(d.dimension)),
            });
          }}
          required
          className="h-10 rounded-md border border-white/15 bg-gk-surface px-3 text-sm text-gk-fg-strong focus:border-gk-accent focus:outline-none"
        >
          <option value="">Selecione um perfil...</option>
          {schema.profiles.map((p) => (
            <option key={p.key} value={p.key}>
              {p.name ? `${p.name} (${p.key})` : p.key}
              {p.dimensions.length === 0 ? " [exclusivo]" : ""}
            </option>
          ))}
        </select>
      </div>

      {allowedPermissions.length > 0 ? (
        <div className="grid gap-1.5">
          <Label>Permissões</Label>
          <div className="flex flex-wrap gap-2">
            {allowedPermissions.map((p) => (
              <label
                key={p.key}
                title={p.requires ? `Exige: ${p.requires}` : undefined}
                className="flex cursor-pointer items-center gap-1.5 rounded border border-white/10 bg-white/5 px-2.5 py-1 text-xs text-gk-fg"
              >
                <input
                  type="checkbox"
                  checked={value.permissions.includes(p.key)}
                  onChange={() =>
                    onChange({
                      ...value,
                      permissions: togglePermission(allowedPermissions, value.permissions, p.key),
                    })
                  }
                />
                <span className="font-mono">{p.key}</span>
              </label>
            ))}
          </div>
        </div>
      ) : null}

      {requiredDims.map((dimKey) => {
        const def = schema.dimensions.find((d) => d.key === dimKey);
        if (!def) return null;
        const selected = value.dimensions.find((d) => d.dimension === dimKey)?.entityId ?? "";
        return (
          <DimensionEntitySelect
            key={dimKey}
            tenantId={tenantId}
            dimension={def}
            selectedEntityId={selected}
            onSelect={(entityId) => {
              const filtered = value.dimensions.filter((d) => d.dimension !== dimKey);
              onChange({
                ...value,
                dimensions: entityId ? [...filtered, { dimension: dimKey, entityId }] : filtered,
              });
            }}
          />
        );
      })}
    </div>
  );
}
