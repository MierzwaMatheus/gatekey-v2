// Regras puras das preferências do usuário (#22): sem Convex, testáveis isoladas.
import { fail } from "./errors";

export type UserPrefsMode = "shared" | "own" | "off";
export type Theme = "light" | "dark" | "system";

export const MAX_DISPLAY_NAME = 80;

/** Campos de uma linha de preferências (global ou de um client). */
export type PrefsFields<S = string> = {
  name?: string;
  photoStorageId?: S;
  theme?: Theme;
  accentColor?: string;
};

export function normalizeDisplayName(raw: string): string {
  const name = raw.trim();
  if (name.length === 0 || /[\r\n\t]/.test(name)) {
    fail("INVALID_PREFS", "Informe um nome sem quebras de linha.");
  }
  if (name.length > MAX_DISPLAY_NAME) {
    fail("INVALID_PREFS", `O nome tem de ter até ${MAX_DISPLAY_NAME} caracteres.`);
  }
  return name;
}

export function normalizeAccentColor(raw: string): string {
  if (!/^#[0-9a-f]{6}$/i.test(raw)) {
    fail("INVALID_PREFS", "A cor de destaque tem de estar no formato #rrggbb.");
  }
  return raw.toLowerCase();
}

/** Onde o app grava: no global (`shared`), na linha do client (`own`); `off` recusa. */
export function prefsTargetFor(mode: UserPrefsMode): "global" | "client" {
  if (mode === "off") fail("PREFS_DISABLED", "Preferências desligadas neste app.");
  return mode === "shared" ? "global" : "client";
}

function pick<S>(fields: PrefsFields<S> | null | undefined): PrefsFields<S> {
  const out: PrefsFields<S> = {};
  if (!fields) return out;
  if (fields.name !== undefined) out.name = fields.name;
  if (fields.photoStorageId !== undefined) out.photoStorageId = fields.photoStorageId;
  if (fields.theme !== undefined) out.theme = fields.theme;
  if (fields.accentColor !== undefined) out.accentColor = fields.accentColor;
  return out;
}

/**
 * Preferências que valem num client:
 * - `shared`: as globais;
 * - `own`: as do client, caindo nas globais no que faltar;
 * - `off`: o app não usa prefs (sem tema/cor), mas nome e foto globais continuam sendo a
 *   identidade do usuário.
 */
export function effectivePrefs<S>(
  mode: UserPrefsMode,
  global: PrefsFields<S> | null | undefined,
  own: PrefsFields<S> | null | undefined,
): PrefsFields<S> {
  const g = pick(global);
  if (mode === "shared") return g;
  if (mode === "own") return { ...g, ...pick(own) };
  const identity: PrefsFields<S> = {};
  if (g.name !== undefined) identity.name = g.name;
  if (g.photoStorageId !== undefined) identity.photoStorageId = g.photoStorageId;
  return identity;
}
