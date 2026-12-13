// Lógica pura do acesso em lote: a linha de cada pessoa guarda só o que difere da
// base; mudanças na base chegam a todos, menos no que a linha sobrescreveu.

export type DimensionValue = { dimension: string; entityId: string };
export type LineGrant = {
  profile: string;
  permissions: string[];
  dimensions: DimensionValue[];
};
export type LineDiff = {
  addPermissions: string[];
  removePermissions: string[];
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
    addPermissions: minus(edited.permissions, base.permissions),
    removePermissions: minus(base.permissions, edited.permissions),
  };
  if (dimKey(edited.dimensions) !== dimKey(base.dimensions)) diff.dimensions = edited.dimensions;
  return diff;
}

export function isEmptyDiff(d: LineDiff): boolean {
  return (
    d.addPermissions.length === 0 && d.removePermissions.length === 0 && d.dimensions === undefined
  );
}

/**
 * Grant final da linha: base + diferença. Permissão cujo "exige" ficou de fora sai
 * (a linha que tirou "homologa" não ganha "edita" quando a base passa a ter).
 */
export function applyDiff(
  base: LineGrant,
  diff: LineDiff,
  permissions: { key: string; requires?: string }[],
): LineGrant {
  let perms = [
    ...new Set([...minus(base.permissions, diff.removePermissions), ...diff.addPermissions]),
  ];
  let changed = true;
  while (changed) {
    changed = false;
    for (const p of perms) {
      const req = permissions.find((x) => x.key === p)?.requires;
      if (req !== undefined && !perms.includes(req)) {
        perms = perms.filter((x) => x !== p);
        changed = true;
      }
    }
  }
  const order = permissions.map((p) => p.key);
  const rank = (k: string) => (order.includes(k) ? order.indexOf(k) : order.length);
  perms.sort((a, b) => rank(a) - rank(b));
  return {
    profile: base.profile,
    permissions: perms,
    dimensions: diff.dimensions ?? base.dimensions,
  };
}

/** Resumo do ajuste da linha: "−homologa +exporta · Norte". */
export function diffLabel(
  diff: LineDiff,
  label: {
    permission: (key: string) => string;
    entity: (d: DimensionValue) => string;
  },
): string {
  const part = (rm: string[], add: string[], f: (k: string) => string) =>
    [...rm.map((k) => `−${f(k)}`), ...add.map((k) => `+${f(k)}`)].join(" ");
  return [
    part(diff.removePermissions, diff.addPermissions, label.permission),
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
