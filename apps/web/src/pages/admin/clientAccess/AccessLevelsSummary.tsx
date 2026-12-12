import type { Schema } from "../UserAppAccessCard";

const label = (x: { key: string; name?: string; description?: string }) =>
  x.name ?? x.description ?? x.key;

/** O que o app oferece: perfis, dimensões, escopos e modificadores, com as descrições. */
export function AccessLevelsSummary({ schema }: { schema: Schema }) {
  const dimName = (key: string) => {
    const d = schema.dimensions.find((x) => x.key === key);
    return d ? (d.name ?? d.key) : key;
  };
  const modName = (key: string) => {
    const m = schema.modifiers.find((x) => x.key === key);
    return m ? (m.description ?? m.key) : key;
  };
  return (
    <section aria-label="Níveis de acesso" className="grid gap-3">
      <h3 className="text-sm font-semibold text-gk-fg-strong">Níveis de acesso</h3>
      <ul className="grid gap-2">
        {schema.profiles.map((p) => (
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
            {(p.modifiers ?? schema.modifiers.map((m) => m.key)).length > 0 ? (
              <p className="text-xs text-gk-muted">
                Modificadores:{" "}
                {(p.modifiers ?? schema.modifiers.map((m) => m.key)).map(modName).join(", ")}
              </p>
            ) : null}
          </li>
        ))}
      </ul>
      {schema.scopes.length > 0 ? (
        <p className="text-xs text-gk-muted">
          Escopos: {schema.scopes.map((s) => s.description ?? s.key).join(", ")}
        </p>
      ) : null}
      {schema.modifiers.some((m) => m.requires) ? (
        <p className="text-xs text-gk-muted">
          {schema.modifiers
            .filter((m) => m.requires)
            .map((m) => `${modName(m.key)} exige ${modName(m.requires!)}`)
            .join(" · ")}
        </p>
      ) : null}
    </section>
  );
}
