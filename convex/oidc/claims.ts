// Ponto único de construção das claims do access token (#12), do id_token e do /userinfo,
// com os mappers declarativos por client (#13). Formato documentado em docs/token.md.

import {
  isMapperAllowed,
  mapperTargets,
  parseTemplate,
  RESERVED_CLAIMS,
  splitPath,
  type TemplatePart,
} from "../lib/mappers";
import type { Mapper, MapperTarget } from "../lib/validators";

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
  /** `metadata` livre do userProfile (fallback de `name`/`picture` e fonte do mapper `userAttribute`). */
  metadata?: Record<string, unknown> | null;
  /** Nome e foto das preferências do usuário no client (T15); têm prioridade sobre o metadata. */
  prefs?: { name?: string; picture?: string } | null;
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

/**
 * Perfil do usuário: e-mail verificado principal e, se houver, `name`/`picture` das preferências
 * (T15) ou, na falta delas, do metadata.
 */
export function userProfileClaims(user: TokenUserContext): UserProfileClaims {
  const profile: UserProfileClaims = {};
  if (user.email) {
    profile.email = user.email;
    profile.email_verified = true;
  }
  const name = user.prefs?.name || stringField(user.metadata, "name");
  if (name) profile.name = name;
  const picture = user.prefs?.picture || stringField(user.metadata, "picture");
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

// ---------------------------------------------------------------------------
// Caminhos "a.b.c" dentro das claims
// ---------------------------------------------------------------------------

type Obj = Record<string, unknown>;

const isPlainObject = (v: unknown): v is Obj =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Cópia profunda de valor JSON (claims nunca compartilham referência com a config). */
const cloneJson = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

function getPath(root: unknown, parts: string[]): unknown {
  let cur: unknown = root;
  for (const p of parts) {
    if (!isPlainObject(cur) || !Object.hasOwn(cur, p)) return undefined;
    cur = cur[p];
  }
  return cur;
}

function setPath(root: Obj, parts: string[], value: unknown) {
  let cur = root;
  for (const p of parts.slice(0, -1)) {
    const next = Object.hasOwn(cur, p) ? cur[p] : undefined;
    if (next === undefined) {
      const created: Obj = {};
      cur[p] = created;
      cur = created;
    } else if (isPlainObject(next)) {
      cur = next;
    } else {
      return; // não pisa em valor que não é objeto
    }
  }
  cur[parts[parts.length - 1]!] = value;
}

function deletePath(root: Obj, parts: string[]): unknown {
  const parent = getPath(root, parts.slice(0, -1));
  const last = parts[parts.length - 1]!;
  if (!isPlainObject(parent) || !Object.hasOwn(parent, last)) return undefined;
  const value = parent[last];
  delete parent[last];
  return value;
}

// ---------------------------------------------------------------------------
// Mappers (#13)
// ---------------------------------------------------------------------------

type PlaceholderPart = Exclude<TemplatePart, { text: string }>;

/** Valor de um marcador do molde para um grant, ou `undefined` se o grant não o tiver. */
function placeholderValue(g: TokenGrant, part: PlaceholderPart): string | undefined {
  if ("profile" in part) return g.profile;
  const d = g.dimensions.find((x) => x.dimension === part.dimension);
  if (!d) return undefined;
  switch (part.field) {
    case "value":
    case "id":
      return d.externalId ?? d.entityId;
    case "externalId":
      return d.externalId;
    case "name":
      return d.name;
    case "type":
      return d.entityType;
  }
}

/** Um string por grant (sem repetir); grant que não preenche todos os marcadores fica de fora. */
function flattenGrants(grants: TokenGrant[], parts: TemplatePart[]): string[] {
  const out: string[] = [];
  for (const g of grants) {
    const pieces = parts.map((part) => ("text" in part ? part.text : placeholderValue(g, part)));
    if (pieces.some((p) => p === undefined || p === "")) continue;
    const value = pieces.join("");
    if (!out.includes(value)) out.push(value);
  }
  return out;
}

function keycloakPreset(claims: Obj, base: BaseAccessClaims, input: BuildClaimsInput) {
  claims.realm_access = { roles: [...base.roles] };
  claims.resource_access = { [input.clientId]: { roles: [...base.roles] } };
  if (input.user.email) {
    claims.preferred_username = input.user.email;
    claims.email = input.user.email;
  }
  claims.email_verified = Boolean(input.user.email);
}

function stripReserved(claims: Obj): Obj {
  for (const key of RESERVED_CLAIMS) delete claims[key];
  return claims;
}

/**
 * Aplica, em ordem, os mappers do client que têm `target` entre os alvos. Mapper que a
 * validação recusaria (ex.: mexe em claim intocável) é ignorado. Claims reservadas que
 * sobrarem são removidas: quem as põe é o emissor.
 */
export function applyMappers(target: MapperTarget, start: Obj, input: BuildClaimsInput): Obj {
  const claims = start;
  let base: BaseAccessClaims | undefined;
  const getBase = () => (base ??= buildBaseAccessClaims(input.user));

  for (const m of input.mappers ?? []) {
    if (!mapperTargets(m).includes(target) || !isMapperAllowed(m)) continue;
    switch (m.kind) {
      case "block":
        if (m.enabled) claims[m.block] = cloneJson(getBase()[m.block]);
        else delete claims[m.block];
        break;
      case "rename": {
        const value = deletePath(claims, splitPath(m.from)!);
        if (value !== undefined) setPath(claims, splitPath(m.to)!, value);
        break;
      }
      case "flattenGrants": {
        const parts = parseTemplate(m.template);
        if (typeof parts === "string") break;
        setPath(claims, splitPath(m.claim)!, flattenGrants(input.user.grants, parts));
        break;
      }
      case "fixedClaim":
        setPath(claims, splitPath(m.claim)!, cloneJson(m.value));
        break;
      case "userAttribute": {
        const value = getPath(input.user.metadata ?? {}, m.path.split(".").slice(1));
        if (value !== undefined) setPath(claims, splitPath(m.claim)!, cloneJson(value));
        break;
      }
      case "preset":
        keycloakPreset(claims, getBase(), input);
        break;
    }
  }
  return stripReserved(claims);
}

// ---------------------------------------------------------------------------
// Emissão
// ---------------------------------------------------------------------------

/**
 * Nível do access token. `full`: base + mappers. Se o token estourar o limite de tamanho,
 * o emissor tenta `reduced` (só `gv` e `access`) e depois `minimal` (só `gv`); os dois
 * levam `gk_truncated: true`.
 */
export type AccessClaimsLevel = "full" | "reduced" | "minimal";

/**
 * Claims do access token: base fixa + mappers do client. Nunca inclui `iss`, `aud`, `sub`,
 * `exp`, `iat`, `jti`, que vêm do emissor; `gv` é sempre o da base.
 */
export function buildAccessClaims(
  input: BuildClaimsInput,
  level: AccessClaimsLevel = "full",
): Claims {
  const base = buildBaseAccessClaims(input.user);
  if (level === "minimal") return { gv: base.gv, gk_truncated: true };
  if (level === "reduced") return { gv: base.gv, access: base.access, gk_truncated: true };
  const { gv, ...rest } = base;
  return { gv, ...applyMappers("access_token", cloneJson(rest), input) };
}

/** Claims de perfil padrão do OIDC conforme os escopos (`email`, `profile`). */
function scopedProfileClaims(user: TokenUserContext, scopes: string[]): Obj {
  const { email, email_verified, name, picture } = userProfileClaims(user);
  const claims: Obj = {};
  if (scopes.includes("email") && email) Object.assign(claims, { email, email_verified });
  if (scopes.includes("profile")) {
    if (name) claims.name = name;
    if (picture) claims.picture = picture;
  }
  return claims;
}

/**
 * Claims de usuário do id_token (sem `iss`, `aud`, `sub`, `exp`, `iat`, `nonce`, `auth_time`):
 * perfil conforme os escopos + mappers com alvo `id_token`. Com `withMappers: false`, só a base.
 */
export function buildIdTokenClaims(
  input: BuildClaimsInput,
  scopes: string[],
  withMappers = true,
): Claims {
  const claims = scopedProfileClaims(input.user, scopes);
  return withMappers ? applyMappers("id_token", claims, input) : claims;
}

/** Corpo do `/userinfo` sem o `sub`: perfil conforme os escopos + mappers com alvo `userinfo`. */
export function buildUserInfoClaims(input: BuildClaimsInput, scopes: string[]): Claims {
  return applyMappers("userinfo", scopedProfileClaims(input.user, scopes), input);
}
