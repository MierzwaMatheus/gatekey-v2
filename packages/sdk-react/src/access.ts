export type GateKeyGrantDimension = {
  id: string;
  type?: string;
  name?: string;
};

export type GateKeyGrant = {
  profile: string;
  scopes: string[];
  modifiers: string[];
  dimensions: Record<string, GateKeyGrantDimension>;
};

export type GateKeyAccessSummary = {
  profiles: string[];
  scopes: string[];
  modifiers: string[];
};

export type ParsedAccess = {
  gv: number | null;
  access: GateKeyAccessSummary;
  roles: string[];
  grants: GateKeyGrant[];
  hasGrantsClaim: boolean;
  truncated: boolean;
};

export type DimensionMatch = Record<string, string> | { key: string; id: string };

export type CanOptions = {
  scope?: string;
  modifier?: string;
  dimension?: DimensionMatch;
};

export const EMPTY_ACCESS: ParsedAccess = {
  gv: null,
  access: { profiles: [], scopes: [], modifiers: [] },
  roles: [],
  grants: [],
  hasGrantsClaim: false,
  truncated: false,
};

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string");
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function parseGrant(raw: unknown): GateKeyGrant | null {
  const obj = asRecord(raw);
  if (!obj || typeof obj.profile !== "string") return null;

  const dimensions: Record<string, GateKeyGrantDimension> = {};
  const rawDims = asRecord(obj.dimensions);
  if (rawDims) {
    for (const [key, val] of Object.entries(rawDims)) {
      const dimObj = asRecord(val);
      if (dimObj && typeof dimObj.id === "string") {
        const entry: GateKeyGrantDimension = { id: dimObj.id };
        if (typeof dimObj.type === "string") entry.type = dimObj.type;
        if (typeof dimObj.name === "string") entry.name = dimObj.name;
        dimensions[key] = entry;
      } else if (typeof val === "string") {
        dimensions[key] = { id: val };
      }
    }
  }

  return {
    profile: obj.profile,
    scopes: asStringArray(obj.scopes),
    modifiers: asStringArray(obj.modifiers),
    dimensions,
  };
}

export function extractAccessFromClaims(
  claims: Record<string, unknown> | null | undefined,
): ParsedAccess {
  if (!claims) return EMPTY_ACCESS;

  const gv = typeof claims.gv === "number" ? claims.gv : null;
  const truncated = claims.gk_truncated === true;

  const rawAccess = asRecord(claims.access);
  const accessProfiles = asStringArray(rawAccess?.profiles ?? claims["access.profiles"]);
  const accessScopes = asStringArray(rawAccess?.scopes ?? claims["access.scopes"]);
  const accessModifiers = asStringArray(rawAccess?.modifiers ?? claims["access.modifiers"]);

  const rawRoles = asStringArray(claims.roles);
  const hasGrantsClaim = Array.isArray(claims.grants);
  const grants = hasGrantsClaim
    ? (claims.grants as unknown[])
        .map(parseGrant)
        .filter((grant): grant is GateKeyGrant => grant !== null)
    : [];

  const roles =
    rawRoles.length > 0
      ? rawRoles
      : accessProfiles.length > 0
        ? accessProfiles
        : [...new Set(grants.map((g) => g.profile))].sort();

  const profiles = accessProfiles.length > 0 ? accessProfiles : roles;

  return {
    gv,
    access: {
      profiles,
      scopes:
        accessScopes.length > 0
          ? accessScopes
          : [...new Set(grants.flatMap((g) => g.scopes))].sort(),
      modifiers:
        accessModifiers.length > 0
          ? accessModifiers
          : [...new Set(grants.flatMap((g) => g.modifiers))].sort(),
    },
    roles,
    grants,
    hasGrantsClaim,
    truncated,
  };
}

function normalizeDimensionMatch(dimension?: DimensionMatch): Array<[string, string]> {
  if (!dimension) return [];
  if (
    "key" in dimension &&
    "id" in dimension &&
    typeof dimension.key === "string" &&
    typeof dimension.id === "string" &&
    Object.keys(dimension).length === 2
  ) {
    return [[dimension.key, dimension.id]];
  }
  return Object.entries(dimension).filter(
    (entry): entry is [string, string] => typeof entry[1] === "string",
  );
}

export function evaluateAccess(
  parsed: ParsedAccess,
  profile?: string | null,
  options?: CanOptions,
): boolean {
  const requiredDims = normalizeDimensionMatch(options?.dimension);
  const requiredScope = options?.scope;
  const requiredModifier = options?.modifier;

  if (parsed.hasGrantsClaim) {
    return parsed.grants.some((grant) => {
      if (profile && grant.profile !== profile) return false;
      if (requiredScope && !grant.scopes.includes(requiredScope)) return false;
      if (requiredModifier && !grant.modifiers.includes(requiredModifier)) return false;
      for (const [dimKey, dimId] of requiredDims) {
        if (grant.dimensions[dimKey]?.id !== dimId) return false;
      }
      return true;
    });
  }

  // Fallback para tokens reduzidos (gk_truncated) ou sem bloco `grants`
  if (requiredDims.length > 0) return false;
  if (profile && !parsed.access.profiles.includes(profile) && !parsed.roles.includes(profile)) {
    return false;
  }
  if (requiredScope && !parsed.access.scopes.includes(requiredScope)) return false;
  if (requiredModifier && !parsed.access.modifiers.includes(requiredModifier)) return false;

  if (!profile && !requiredScope && !requiredModifier) {
    return parsed.access.profiles.length > 0 || parsed.roles.length > 0;
  }
  return true;
}
