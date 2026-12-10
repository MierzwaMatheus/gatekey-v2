import { fail } from "./errors";
import { assertKey } from "./keys";

export type AccessSchemaInput = {
  profiles: { key: string; dimensions: string[] }[];
  scopes: { key: string }[];
  modifiers: { key: string }[];
  dimensions: { key: string; entityType: string; dependsOn?: string }[];
};

function assertUniqueKeys(items: { key: string }[], what: string) {
  const seen = new Set<string>();
  for (const { key } of items) {
    assertKey(key, what);
    if (seen.has(key)) fail("DUPLICATE_KEY", `${what} "${key}" repetido.`);
    seen.add(key);
  }
}

/** Perfil sem dimensão é exclusivo (#7): não convive com outro grant no mesmo client. */
export function isExclusiveProfile(profile: { dimensions: string[] }) {
  return profile.dimensions.length === 0;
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
