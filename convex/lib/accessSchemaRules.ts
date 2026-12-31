import { fail } from "./errors";
import { inviteTextProblem } from "./inviteText";
import { assertKey } from "./keys";

export type AccessSchemaInput = {
  profiles: ProfileRule[];
  permissions: PermissionRule[];
  dimensions: DimensionRule[];
};

/** Permissão do app. `requires`: só vale junto com esta outra (ex.: editor exige homologacao). */
export type PermissionRule = { key: string; description?: string; requires?: string };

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
  /** Permissões que o perfil aceita. Ausente ou vazia = todas as do app. */
  permissions?: string[];
  /** Permissões que vêm marcadas no grant; subconjunto das aceitas. */
  defaultPermissions?: string[];
  exclusive?: boolean;
  atLeastOne?: boolean;
  invite?: { sender: string; purpose: string };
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
const INVITE_SENDER_MAX = 60;
const INVITE_PURPOSE_MAX = 80;

/** O texto vai no assunto do e-mail: curto e numa linha só. */
function isInviteText(text: string, max: number) {
  // eslint-disable-next-line no-control-regex
  return text.trim() !== "" && text.length <= max && !/[\u0000-\u001f\u007f]/.test(text);
}

export function validateAccessSchema(s: AccessSchemaInput) {
  assertUniqueKeys(s.profiles, "Perfil");
  assertUniqueKeys(s.permissions, "Permissão");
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

  for (const p of s.profiles) {
    if (
      p.invite &&
      !(
        isInviteText(p.invite.sender, INVITE_SENDER_MAX) &&
        isInviteText(p.invite.purpose, INVITE_PURPOSE_MAX)
      )
    ) {
      fail(
        "INVALID_INVITE_TEXT",
        `Perfil "${p.key}": o convite precisa de quem convida (até ${INVITE_SENDER_MAX} letras) e para quê (até ${INVITE_PURPOSE_MAX}), numa linha só.`,
      );
    }
    for (const text of p.invite ? [p.invite.sender, p.invite.purpose] : []) {
      const problem = inviteTextProblem(text, p.dimensions);
      if (problem) fail("INVALID_INVITE_TEXT", `Perfil "${p.key}": no convite, ${problem}.`);
    }
  }

  const permissionKeys = new Set(s.permissions.map((p) => p.key));
  for (const p of s.permissions) {
    if (p.requires !== undefined && !permissionKeys.has(p.requires)) {
      fail("INVALID_REQUIRES", `Permissão "${p.key}" exige "${p.requires}", que o app não tem.`);
    }
  }
  for (const p of s.permissions) {
    const visited = new Set<string>([p.key]);
    let next = p.requires;
    while (next !== undefined) {
      if (visited.has(next)) fail("REQUIRES_CYCLE", `Ciclo de requires a partir de "${p.key}".`);
      visited.add(next);
      next = s.permissions.find((x) => x.key === next)?.requires;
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
    for (const k of [...(p.permissions ?? []), ...(p.defaultPermissions ?? [])]) {
      if (!permissionKeys.has(k)) {
        fail("UNKNOWN_PERMISSION", `Perfil "${p.key}" traz a permissão "${k}", que o app não tem.`);
      }
    }
    for (const k of p.permissions ?? []) {
      const missing = requiresChain(s.permissions, k).find((r) => !profileAccepts(p, r));
      if (missing !== undefined) {
        fail(
          "PROFILE_REQUIRES_NOT_ACCEPTED",
          `Perfil "${p.key}" aceita "${k}", que exige "${missing}", mas não aceita "${missing}".`,
        );
      }
    }
    for (const k of p.defaultPermissions ?? []) {
      if (!profileAccepts(p, k)) {
        fail(
          "DEFAULT_NOT_ACCEPTED",
          `Perfil "${p.key}": a permissão "${k}" vem marcada, mas o perfil não a aceita.`,
        );
      }
    }
    const [unmet] = unmetRequires(s.permissions, p.defaultPermissions ?? []);
    if (unmet !== undefined) {
      fail(
        "DEFAULT_REQUIRES_UNMET",
        `Perfil "${p.key}": "${unmet.key}" vem marcada sem "${unmet.requires}", que ela exige.`,
      );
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

/** O perfil aceita esta permissão? Lista ausente ou vazia = aceita todas. */
export function profileAccepts(profile: { permissions?: string[] }, key: string): boolean {
  const accepted = profile.permissions ?? [];
  return accepted.length === 0 || accepted.includes(key);
}

/**
 * Cadeia de `requires` de uma permissão, da mais próxima à mais distante
 * (gestor → ["editor", "homologacao"]). Sem a permissão ou sem requires: [].
 * Para no primeiro repetido, então não trava num schema ainda não validado.
 */
export function requiresChain(permissions: PermissionRule[], key: string): string[] {
  const byKey = new Map(permissions.map((p) => [p.key, p]));
  const chain: string[] = [];
  const seen = new Set<string>([key]);
  let next = byKey.get(key)?.requires;
  while (next !== undefined && !seen.has(next)) {
    chain.push(next);
    seen.add(next);
    next = byKey.get(next)?.requires;
  }
  return chain;
}

/** Permissões marcadas sem a que elas exigem (só o requires direto de cada uma). */
export function unmetRequires(
  permissions: PermissionRule[],
  granted: string[],
): { key: string; requires: string }[] {
  const has = new Set(granted);
  const unmet: { key: string; requires: string }[] = [];
  for (const key of granted) {
    const requires = permissions.find((p) => p.key === key)?.requires;
    if (requires !== undefined && !has.has(requires)) unmet.push({ key, requires });
  }
  return unmet;
}

/** Permissões do conjunto que o perfil não aceita. */
export function unacceptedPermissions(
  profile: { permissions?: string[] },
  granted: string[],
): string[] {
  return granted.filter((k) => !profileAccepts(profile, k));
}
