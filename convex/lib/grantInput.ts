import { v } from "convex/values";
import { dimensionValue } from "../schema/access";

/**
 * O que se pede num grant (também é o formato do convite e da aprovação).
 * Fica num módulo folha para não entrar em ciclo de import (grants ↔ oidc/store).
 */
export const grantInput = {
  profile: v.string(),
  permissions: v.optional(v.array(v.string())),
  dimensions: v.optional(v.array(dimensionValue)),
};

export type PermissionsLike = {
  permissions?: string[];
  scopes?: string[];
  modifiers?: string[];
};

/**
 * Permissões de um grant, convite ou pendingAppAccess.
 * Suporta documentos legados que ainda só têm `scopes`/`modifiers` (antes da migração).
 */
export function grantPermissions(doc: PermissionsLike): string[] {
  if (doc.permissions !== undefined) return doc.permissions;
  return [...new Set([...(doc.scopes ?? []), ...(doc.modifiers ?? [])])].sort();
}
