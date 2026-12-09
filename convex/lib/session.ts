import { fail } from "./errors";
import type { SessionConfig, SessionConfigPatch } from "./validators";

const DAY = 24 * 3600;

/** Padrões do #11: access 5 min, refresh idle 7d / máx. 30d, SSO idle 7d / máx. 30d. */
export const DEFAULT_SESSION: SessionConfig = {
  accessTokenTtlSec: 300,
  refreshIdleSec: 7 * DAY,
  refreshMaxSec: 30 * DAY,
  ssoIdleSec: 7 * DAY,
  ssoMaxSec: 30 * DAY,
};

/** Aplica a sobrescrita sobre a base e valida a coerência do resultado. */
export function resolveSession(base: SessionConfig, patch?: SessionConfigPatch): SessionConfig {
  const merged = { ...base };
  for (const [key, value] of Object.entries(patch ?? {})) {
    if (value !== undefined) merged[key as keyof SessionConfig] = value;
  }
  assertSessionConfig(merged);
  return merged;
}

export function assertSessionConfig(s: SessionConfig) {
  const all = Object.values(s);
  if (all.some((n) => !Number.isInteger(n) || n <= 0)) {
    fail("INVALID_SESSION_CONFIG", "Tempos de sessão devem ser inteiros positivos (segundos).");
  }
  if (s.refreshIdleSec > s.refreshMaxSec || s.ssoIdleSec > s.ssoMaxSec) {
    fail("INVALID_SESSION_CONFIG", "O tempo ocioso não pode passar do máximo.");
  }
  if (s.accessTokenTtlSec > s.refreshIdleSec) {
    fail("INVALID_SESSION_CONFIG", "O access token não pode durar mais que o refresh.");
  }
}
