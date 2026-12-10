import { fail } from "./errors";

/** Escopos da Management API (#9, #23). Nenhum deles cria client nem mexe em accessSchema. */
export const MANAGEMENT_SCOPES = [
  "entities:read",
  "entities:write",
  "invites:read",
  "invites:write",
  "grants:read",
  "grants:write",
  "notifications:write",
] as const;

export type ManagementScope = (typeof MANAGEMENT_SCOPES)[number];

const KNOWN = new Set<string>(MANAGEMENT_SCOPES);

export function isManagementScope(value: string): value is ManagementScope {
  return KNOWN.has(value);
}

/** Recusa escopo que não existe na Management API (ex.: `clients:write`). */
export function assertManagementScopes(scopes: string[]): void {
  for (const s of scopes) {
    if (!KNOWN.has(s)) fail("INVALID_MANAGEMENT_SCOPE", `Escopo de gestão desconhecido: ${s}`);
  }
}

/**
 * Escopos que o `client_credentials` coloca no token: o que o app pediu, limitado ao que o
 * client pode (`managementScopes`). Sem pedido, leva todos os permitidos. Ordem estável.
 */
export function resolveTokenScopes(allowed: string[] | undefined, requested: string[]): string[] {
  const allowedSet = new Set<string>((allowed ?? []).filter(isManagementScope));
  const wanted = requested.length === 0 ? [...allowedSet] : requested;
  return [...new Set(wanted.filter((s) => allowedSet.has(s)))].sort();
}
