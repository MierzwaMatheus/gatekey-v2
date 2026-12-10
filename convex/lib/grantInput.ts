import { v } from "convex/values";
import { dimensionValue } from "../schema/access";

/**
 * O que se pede num grant (também é o formato do convite e da aprovação).
 * Fica num módulo folha para não entrar em ciclo de import (grants ↔ oidc/store).
 */
export const grantInput = {
  profile: v.string(),
  scopes: v.optional(v.array(v.string())),
  modifiers: v.optional(v.array(v.string())),
  dimensions: v.optional(v.array(dimensionValue)),
};
