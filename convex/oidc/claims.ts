// Ponto único de construção das claims do access token (#12), do id_token e do /userinfo,
// com os mappers declarativos por client (#13). Formato documentado em docs/token.md.

import type { Mapper } from "../lib/validators";

export type TokenGrantDimension = {
  dimension: string;
  entityId: string;
  externalId?: string;
  /** `type` da entidade (key do entityType). */
  entityType?: string;
  /** Nome da entidade para exibição. */
  name?: string;
};

export type TokenGrant = {
  profile: string;
  scopes: string[];
  modifiers: string[];
  dimensions: TokenGrantDimension[];
};

/** Tudo o que o emissor sabe do usuário no client. */
export type TokenUserContext = {
  gv: number;
  /** E-mail principal verificado, ou `null`. */
  email: string | null;
  /** `metadata` livre do userProfile (fonte de `name`, `picture` e do mapper `userAttribute`). */
  metadata?: Record<string, unknown> | null;
  grants: TokenGrant[];
};

export type BuildClaimsInput = {
  user: TokenUserContext;
  /** `clientId` público (o `aud`); usado pelo preset Keycloak em `resource_access`. */
  clientId: string;
  mappers?: Mapper[];
};

export type ClaimsDimension = { id: string; type?: string; name?: string };

export type ClaimsGrant = {
  profile: string;
  scopes: string[];
  modifiers: string[];
  dimensions: Record<string, ClaimsDimension>;
};

export type UserProfileClaims = {
  email?: string;
  email_verified?: boolean;
  name?: string;
  picture?: string;
};

export type BaseAccessClaims = {
  gv: number;
  access: { profiles: string[]; scopes: string[]; modifiers: string[] };
  roles: string[];
  grants: ClaimsGrant[];
  profile: UserProfileClaims;
};

export type Claims = Record<string, unknown>;

const uniqueSorted = (values: Iterable<string>): string[] => [...new Set(values)].sort();

function stringField(metadata: Record<string, unknown> | null | undefined, key: string) {
  const value = metadata?.[key];
  return typeof value === "string" && value !== "" ? value : undefined;
}

/** Perfil do usuário: e-mail verificado principal e, se houver, `name`/`picture` do metadata. */
export function userProfileClaims(user: TokenUserContext): UserProfileClaims {
  const profile: UserProfileClaims = {};
  if (user.email) {
    profile.email = user.email;
    profile.email_verified = true;
  }
  const name = stringField(user.metadata, "name");
  if (name) profile.name = name;
  const picture = stringField(user.metadata, "picture");
  if (picture) profile.picture = picture;
  return profile;
}

/** Base fixa (#12): `gv`, `access`, `roles`, `grants`, `profile`. */
export function buildBaseAccessClaims(user: TokenUserContext): BaseAccessClaims {
  const profiles = uniqueSorted(user.grants.map((g) => g.profile));
  const grants = user.grants.map((g) => {
    const dimensions: Record<string, ClaimsDimension> = {};
    for (const d of g.dimensions) {
      const dim: ClaimsDimension = { id: d.externalId ?? d.entityId };
      if (d.entityType) dim.type = d.entityType;
      if (d.name) dim.name = d.name;
      dimensions[d.dimension] = dim;
    }
    return { profile: g.profile, scopes: [...g.scopes], modifiers: [...g.modifiers], dimensions };
  });
  return {
    gv: user.gv,
    access: {
      profiles,
      scopes: uniqueSorted(user.grants.flatMap((g) => g.scopes)),
      modifiers: uniqueSorted(user.grants.flatMap((g) => g.modifiers)),
    },
    roles: profiles,
    grants,
    profile: userProfileClaims(user),
  };
}

/**
 * Claims do access token: base fixa + mappers do client. Nunca inclui `iss`, `aud`, `sub`,
 * `exp`, `iat`, `jti`, que vêm do emissor.
 */
export function buildAccessClaims(input: BuildClaimsInput): Claims {
  return { ...buildBaseAccessClaims(input.user) };
}
