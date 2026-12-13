import { schemaPermissions } from "../accessSchemaBuilder";
import type { Schema } from "../UserAppAccessCard";

const label = (x: { key: string; name?: string; description?: string }) =>
  x.name ?? x.description ?? x.key;

/** O que o app oferece: perfis, dimensões e permissões, com as descrições. */
export function AccessLevelsSummary({ schema }: { schema: Schema }) {
  const allPermissions = schemaPermissions(schema);
  const dimName = (key: string) => {
    const d = schema.dimensions.find((x) => x.key === key);
    return d ? (d.name ?? d.key) : key;
  };
  const permName = (key: string) => {
    const p = allPermissions.find((x) => x.key === key);
    return p ? (p.description ?? p.key) : key;
  };
  return (
    <section aria-label="Níveis de acesso" className="grid gap-3">
      <h3 className="text-sm font-semibold text-gk-fg-strong">Níveis de acesso</h3>
      <ul className="grid gap-2">
        {schema.profiles.map((p) => {
          const accepted =
            p.permissions && p.permissions.length > 0
              ? p.permissions
              : allPermissions.map((x) => x.key);
          return (
            <li key={p.key} className="rounded border border-white/10 bg-white/5 p-3 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-gk-fg-strong">{label(p)}</span>
                <code className="font-mono text-xs text-gk-muted">{p.key}</code>
                {(p.exclusive ?? p.dimensions.length === 0) ? (
                  <span className="text-xs text-amber-300">exclusivo</span>
                ) : null}
                {p.atLeastOne ? (
                  <span className="text-xs text-gk-accent-2">o app sempre precisa de um</span>
                ) : null}
              </div>
              {p.description ? <p className="text-xs text-gk-muted">{p.description}</p> : null}
              {p.dimensions.length > 0 ? (
                <p className="text-xs text-gk-muted">
                  Escolhe: {p.dimensions.map(dimName).join(", ")}
                </p>
              ) : null}
              {accepted.length > 0 ? (
                <p className="text-xs text-gk-muted">
                  Permissões: {accepted.map(permName).join(", ")}
                </p>
              ) : null}
            </li>
          );
        })}
      </ul>
      {allPermissions.some((p) => p.requires) ? (
        <p className="text-xs text-gk-muted">
          {allPermissions
            .filter((p) => p.requires)
            .map((p) => `${permName(p.key)} exige ${permName(p.requires!)}`)
            .join(" · ")}
        </p>
      ) : null}
    </section>
  );
}
