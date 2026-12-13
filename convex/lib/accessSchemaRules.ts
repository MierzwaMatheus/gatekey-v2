import { fail } from "./errors";
import { assertKey } from "./keys";

export type AccessSchemaInput = {
  profiles: ProfileRule[];
  scopes: { key: string }[];
  modifiers: { key: string; requires?: string }[];
  dimensions: DimensionRule[];
};

export type DimensionRule = {
  key: string;
  entityType: string;
  entityTypes?: string[];
  dependsOn?: string;
  within?: string[];
};

/** Tipos de entidade que a dimensão aceita. */
export function dimensionTypes(d: { entityType: string; entityTypes?: string[] }): string[] {
  return d.entityTypes && d.entityTypes.length > 0 ? d.entityTypes : [d.entityType];
}

function assertUniqueKeys(items: { key: string }[], what: string) {
  const seen = new Set<string>();
  for (const { key } of items) {
    assertKey(key, what);
    if (seen.has(key)) fail("DUPLICATE_KEY", `${what} "${key}" repetido.`);
    seen.add(key);
  }
}

export type ProfileRule = {
  key: string;
  dimensions: string[];
  multiple?: string[];
  modifiers?: string[];
  exclusive?: boolean;
  atLeastOne?: boolean;
  defaultScopes?: string[];
};

/**
 * Perfil exclusivo não convive com outro grant no mesmo client (#7). Declarado no
 * JSON (`exclusive`); sem a marca, vale o padrão antigo: exclusivo se não tem dimensão.
 */
export function isExclusiveProfile(profile: { dimensions: string[]; exclusive?: boolean }) {
  return profile.exclusive ?? profile.dimensions.length === 0;
}

export type GrantShape = {
  profile: string;
  dimensions: { dimension: string; entityId: string }[];
};
export type GrantConflict = "DUPLICATE_GRANT" | "EXCLUSIVE_CONFLICT";

export const CONFLICT_MESSAGES: Record<GrantConflict, string> = {
  DUPLICATE_GRANT: "O usuário já tem este grant.",
  EXCLUSIVE_CONFLICT: "Perfil exclusivo não convive com outro grant no client.",
};

function sameDimensions(a: GrantShape["dimensions"], b: GrantShape["dimensions"]) {
  // Várias entidades na mesma dimensão: compara como conjunto.
  if (a.length !== b.length) return false;
  return a.every((x) => b.some((y) => y.dimension === x.dimension && y.entityId === x.entityId));
}

/**
 * Único lugar da regra de convivência de grants de um usuário num client (#7).
 * Hoje: grant repetido é recusado e perfil exclusivo não convive com nenhum outro grant.
 * Convites, aceite, aprovação e cadastro aberto passam todos por aqui.
 */
export function findGrantConflict(
  profiles: ProfileRule[],
  candidate: GrantShape,
  existing: GrantShape[],
): GrantConflict | null {
  const isExclusive = (key: string) => {
    const p = profiles.find((x) => x.key === key);
    return p ? isExclusiveProfile(p) : false;
  };
  const candidateExclusive = isExclusive(candidate.profile);
  for (const g of existing) {
    if (g.profile === candidate.profile && sameDimensions(g.dimensions, candidate.dimensions)) {
      return "DUPLICATE_GRANT";
    }
  }
  if (existing.length > 0 && (candidateExclusive || existing.some((g) => isExclusive(g.profile)))) {
    return "EXCLUSIVE_CONFLICT";
  }
  return null;
}

/**
 * Regras que não dependem do banco. `entityType` existente é checado à parte,
 * porque depende do tenant.
 */
export function validateAccessSchema(s: AccessSchemaInput) {
  assertUniqueKeys(s.profiles, "Perfil");
  assertUniqueKeys(s.scopes, "Escopo");
  assertUniqueKeys(s.modifiers, "Modificador");
  assertUniqueKeys(s.dimensions, "Dimensão");

  const dims = new Map(s.dimensions.map((d) => [d.key, d]));

  for (const d of s.dimensions) {
    if (d.entityTypes !== undefined) {
      const types = new Set(d.entityTypes);
      if (
        d.entityTypes.length === 0 ||
        types.size !== d.entityTypes.length ||
        !types.has(d.entityType)
      ) {
        fail(
          "INVALID_ENTITY_TYPES",
          `Dimensão "${d.key}": a lista de tipos precisa trazer "${d.entityType}" e não repetir.`,
        );
      }
    }
    if (
      d.within !== undefined &&
      (d.within.length === 0 || new Set(d.within).size !== d.within.length)
    ) {
      fail("INVALID_WITHIN", `Dimensão "${d.key}": a trava precisa de entidades, sem repetir.`);
    }
  }

  for (const d of s.dimensions) {
    if (d.dependsOn === undefined) continue;
    if (d.dependsOn === d.key || !dims.has(d.dependsOn)) {
      fail("INVALID_DEPENDS_ON", `Dimensão "${d.key}" depende de "${d.dependsOn}", que não serve.`);
    }
  }

  for (const d of s.dimensions) {
    const visited = new Set<string>([d.key]);
    let next = d.dependsOn;
    while (next !== undefined) {
      if (visited.has(next)) fail("DEPENDENCY_CYCLE", `Ciclo de dependsOn a partir de "${d.key}".`);
      visited.add(next);
      next = dims.get(next)?.dependsOn;
    }
  }

  const modifierKeys = new Set(s.modifiers.map((m) => m.key));
  for (const m of s.modifiers) {
    if (m.requires !== undefined && (m.requires === m.key || !modifierKeys.has(m.requires))) {
      fail("INVALID_REQUIRES", `Modificador "${m.key}" exige "${m.requires}", que não serve.`);
    }
  }
  for (const p of s.profiles) {
    for (const dk of p.multiple ?? []) {
      if (!p.dimensions.includes(dk)) {
        fail(
          "INVALID_MULTIPLE",
          `Perfil "${p.key}": "${dk}" em multiple precisa estar nas dimensões.`,
        );
      }
    }
  }
  for (const p of s.profiles) {
    for (const mk of p.modifiers ?? []) {
      if (!modifierKeys.has(mk))
        fail("UNKNOWN_MODIFIER", `Perfil "${p.key}" usa modificador "${mk}".`);
    }
  }
  const scopeKeySet = new Set(s.scopes.map((sc) => sc.key));
  for (const p of s.profiles) {
    for (const sk of p.defaultScopes ?? []) {
      if (!scopeKeySet.has(sk))
        fail("UNKNOWN_SCOPE", `Perfil "${p.key}" traz a permissão "${sk}", que o app não tem.`);
    }
  }

  for (const p of s.profiles) {
    const own = new Set<string>();
    for (const dk of p.dimensions) {
      if (!dims.has(dk)) fail("UNKNOWN_DIMENSION", `Perfil "${p.key}" usa dimensão "${dk}".`);
      if (own.has(dk)) fail("DUPLICATE_KEY", `Perfil "${p.key}" repete a dimensão "${dk}".`);
      own.add(dk);
    }
    for (const dk of p.dimensions) {
      const dep = dims.get(dk)?.dependsOn;
      if (dep !== undefined && !own.has(dep)) {
        fail(
          "DEPENDENCY_NOT_IN_PROFILE",
          `Perfil "${p.key}" usa "${dk}", que depende de "${dep}", mas não inclui "${dep}".`,
        );
      }
    }
  }
}
