// Ponto único de construção das claims do access token (#12).
// Na T9, os mappers declarativos por client (#13) serão aplicados aqui.

export type ResolvedGrantDimension = {
  dimension: string;
  entityId: string;
  externalId?: string;
};

export type ResolvedGrantForClaims = {
  profile: string;
  scopes: string[];
  modifiers: string[];
  dimensions: ResolvedGrantDimension[];
};

export type BuildAccessClaimsInput = {
  gv: number;
  email?: string | null;
  profileMetadata?: Record<string, unknown> | null;
  grants: ResolvedGrantForClaims[];
};

export type AccessTokenClaims = {
  gv: number;
  access: {
    profiles: string[];
    scopes: string[];
    modifiers: string[];
  };
  roles: string[];
  grants: Array<{
    profile: string;
    scopes: string[];
    modifiers: string[];
    dimensions: Record<string, string>;
  }>;
  profile: Record<string, unknown>;
};

const uniqueSorted = (values: Iterable<string>): string[] => [...new Set(values)].sort();

/**
 * Monta as claims base (#12) do access token: `gv`, `access`, `roles`, `grants`, `profile`.
 * Nunca inclui claims reservadas (`iss`, `aud`, `sub`, `exp`, `iat`, `jti`), que vêm do emissor.
 */
export function buildAccessClaims(input: BuildAccessClaimsInput): AccessTokenClaims {
  const profiles = uniqueSorted(input.grants.map((g) => g.profile));
  const scopes = uniqueSorted(input.grants.flatMap((g) => g.scopes));
  const modifiers = uniqueSorted(input.grants.flatMap((g) => g.modifiers));

  const grants = input.grants.map((g) => {
    const dimensions: Record<string, string> = {};
    for (const d of g.dimensions) {
      dimensions[d.dimension] = d.externalId ?? d.entityId;
    }
    return {
      profile: g.profile,
      scopes: [...g.scopes],
      modifiers: [...g.modifiers],
      dimensions,
    };
  });

  const profile: Record<string, unknown> = {
    ...(input.profileMetadata ?? {}),
  };
  if (input.email) {
    profile.email = input.email;
  }

  return {
    gv: input.gv,
    access: { profiles, scopes, modifiers },
    roles: profiles,
    grants,
    profile,
  };
}
