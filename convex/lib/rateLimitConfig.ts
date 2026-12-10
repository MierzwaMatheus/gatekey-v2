const MIN = 60_000;
const HOUR = 60 * MIN;

export type RateLimitConfig = {
  /** Tentativas permitidas por janela. */
  limit: number;
  /** Tamanho da janela fixa, em ms. */
  windowMs: number;
};

/**
 * Limites nomeados (#19). Único lugar para ajustar valores.
 * Nome = `<operação>.<tipo da chave>`: a chave é o e-mail (minúsculo), o IP ou o clientId.
 */
export const RATE_LIMITS = {
  "login.email": { limit: 5, windowMs: 15 * MIN },
  "login.ip": { limit: 20, windowMs: 15 * MIN },
  "reset.email": { limit: 3, windowMs: HOUR },
  "reset.ip": { limit: 10, windowMs: HOUR },
  "token.client": { limit: 600, windowMs: MIN },
  "token.ip": { limit: 120, windowMs: MIN },
  "invite.accept.ip": { limit: 10, windowMs: HOUR },
} as const satisfies Record<string, RateLimitConfig>;

export type RateLimitName = keyof typeof RATE_LIMITS;

export const rateLimitNames = Object.keys(RATE_LIMITS) as RateLimitName[];

/** Contador de janela vencida é descartado depois da maior janela + folga. */
export const RATE_LIMIT_PURGE_AFTER_MS = 24 * HOUR;
