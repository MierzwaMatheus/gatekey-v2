// Lógica pura do acesso em lote: a linha de cada pessoa guarda só o que difere da
// base; mudanças na base chegam a todos, menos no que a linha sobrescreveu.

export type DimensionValue = { dimension: string; entityId: string };
export type LineGrant = {
  profile: string;
  scopes: string[];
  modifiers: string[];
  dimensions: DimensionValue[];
};
export type LineDiff = {
  addModifiers: string[];
  removeModifiers: string[];
  addScopes: string[];
  removeScopes: string[];
  /** Entidades próprias da linha; ausente = as da base. */
  dimensions?: DimensionValue[];
};

const minus = (a: string[], b: string[]) => a.filter((x) => !b.includes(x));
const dimKey = (ds: DimensionValue[]) =>
  ds
    .map((d) => `${d.dimension}=${d.entityId}`)
    .sort()
    .join("|");

/** Diferença entre o que a linha quer e a base. */
export function diffOf(base: LineGrant, edited: LineGrant): LineDiff {
  const diff: LineDiff = {
    addModifiers: minus(edited.modifiers, base.modifiers),
    removeModifiers: minus(base.modifiers, edited.modifiers),
    addScopes: minus(edited.scopes, base.scopes),
    removeScopes: minus(base.scopes, edited.scopes),
  };
  if (dimKey(edited.dimensions) !== dimKey(base.dimensions)) diff.dimensions = edited.dimensions;
  return diff;
}

export function isEmptyDiff(d: LineDiff): boolean {
  return (
    d.addModifiers.length === 0 &&
    d.removeModifiers.length === 0 &&
    d.addScopes.length === 0 &&
    d.removeScopes.length === 0 &&
    d.dimensions === undefined
  );
}

/**
 * Grant final da linha: base + diferença. Modificador cujo "exige" ficou de fora sai
 * (a linha que tirou "homologa" não ganha "edita" quando a base passa a ter).
 */
export function applyDiff(
  base: LineGrant,
  diff: LineDiff,
  modifiers: { key: string; requires?: string }[],
): LineGrant {
  let mods = [...new Set([...minus(base.modifiers, diff.removeModifiers), ...diff.addModifiers])];
  let changed = true;
  while (changed) {
    changed = false;
    for (const m of mods) {
      const req = modifiers.find((x) => x.key === m)?.requires;
      if (req !== undefined && !mods.includes(req)) {
        mods = mods.filter((x) => x !== m);
        changed = true;
      }
    }
  }
  const order = modifiers.map((m) => m.key);
  const rank = (k: string) => (order.includes(k) ? order.indexOf(k) : order.length);
  mods.sort((a, b) => rank(a) - rank(b));
  return {
    profile: base.profile,
    scopes: [...new Set([...minus(base.scopes, diff.removeScopes), ...diff.addScopes])],
    modifiers: mods,
    dimensions: diff.dimensions ?? base.dimensions,
  };
}

/** Resumo do ajuste da linha: "−homologa +exporta · −pedidos:read · Norte". */
export function diffLabel(
  diff: LineDiff,
  label: {
    modifier: (key: string) => string;
    scope: (key: string) => string;
    entity: (d: DimensionValue) => string;
  },
): string {
  const part = (rm: string[], add: string[], f: (k: string) => string) =>
    [...rm.map((k) => `−${f(k)}`), ...add.map((k) => `+${f(k)}`)].join(" ");
  return [
    part(diff.removeModifiers, diff.addModifiers, label.modifier),
    part(diff.removeScopes, diff.addScopes, label.scope),
    diff.dimensions?.map(label.entity).join(", ") ?? "",
  ]
    .filter(Boolean)
    .join(" · ");
}

/** E-mails colados de uma planilha ou lista: normalizados e sem repetir. */
export function parseEmails(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.split(/[\s,;]+/)) {
    const e = raw.trim().toLowerCase();
    if (e.includes("@") && !out.includes(e)) out.push(e);
  }
  return out;
}

export function matchEmails(
  emails: string[],
  people: { key: string; email: string | null }[],
): { matched: string[]; unknown: string[] } {
  const matched: string[] = [];
  const unknown: string[] = [];
  for (const e of emails) {
    const p = people.find((x) => x.email?.toLowerCase() === e);
    if (p) matched.push(p.key);
    else unknown.push(e);
  }
  return { matched, unknown };
}
