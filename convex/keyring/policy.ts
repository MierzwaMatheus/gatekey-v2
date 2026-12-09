// Política de ciclo de vida do chaveiro (pura, sem banco nem relógio próprio).
//
// pending  → publicada no JWKS, ainda não assina (dá tempo de os caches de JWKS
//            dos clients a buscarem antes do primeiro token com o novo kid).
// active   → assina; uma só por vez.
// overlap  → não assina mais, continua no JWKS até o último token emitido com
//            ela expirar (maior vida de token = refresh de 30 dias, decisão #11).
// retired  → fora do JWKS; a parte privada é apagada.

export const DAY_MS = 24 * 60 * 60 * 1000;

/** Uma chave assina por 90 dias (decisão #10). */
export const ROTATION_INTERVAL_MS = 90 * DAY_MS;

/** Tempo mínimo que a próxima chave fica publicada antes de assinar. */
export const PREPUBLISH_LEAD_MS = 7 * DAY_MS;

/** Maior tempo de vida de token emitido pelo GateKey (refresh máximo, #11). */
export const MAX_TOKEN_LIFETIME_MS = 30 * DAY_MS;

/** Sobreposição: a antiga fica no JWKS pela vida máxima de um token + 1 dia de folga. */
export const OVERLAP_MS = MAX_TOKEN_LIFETIME_MS + DAY_MS;

export type KeyStatus = "pending" | "active" | "overlap" | "retired";

export type KeyState<Id = string> = {
  id: Id;
  status: KeyStatus;
  activatesAt: number;
  activatedAt?: number;
  retiresAt?: number;
};

export type LifecyclePlan<Id = string> = {
  /** Pendentes que passam a ativas agora. */
  promote: Id[];
  /** Ativas que passam a sobreposição, com a data de aposentadoria. */
  demote: { id: Id; retiresAt: number }[];
  /** Sobreposições vencidas. */
  retire: Id[];
  /** Chave nova que precisa ser gerada (fora da transação, numa action). */
  need: null | { kind: "active" } | { kind: "pending"; activatesAt: number };
};

/** Decide as transições do chaveiro no instante `now`. */
export function planLifecycle<Id>(keys: KeyState<Id>[], now: number): LifecyclePlan<Id> {
  const plan: LifecyclePlan<Id> = {
    promote: [],
    demote: [],
    retire: [],
    need: null,
  };

  const actives = keys
    .filter((k) => k.status === "active")
    .sort((a, b) => (b.activatedAt ?? 0) - (a.activatedAt ?? 0));
  const pendings = keys
    .filter((k) => k.status === "pending")
    .sort((a, b) => a.activatesAt - b.activatesAt);

  let current = actives[0];
  for (const extra of actives.slice(1)) {
    plan.demote.push({ id: extra.id, retiresAt: now + OVERLAP_MS });
  }

  const next = pendings[0];
  if (next && (!current || next.activatesAt <= now)) {
    plan.promote.push(next.id);
    if (current) {
      plan.demote.push({ id: current.id, retiresAt: now + OVERLAP_MS });
    }
    current = { ...next, status: "active", activatedAt: now };
  }

  for (const key of keys) {
    if (key.status === "overlap" && key.retiresAt !== undefined && key.retiresAt <= now) {
      plan.retire.push(key.id);
    }
  }

  if (!current) {
    plan.need = { kind: "active" };
  } else {
    const hasNext = pendings.some((p) => p.id !== current.id);
    const dueAt = (current.activatedAt ?? current.activatesAt) + ROTATION_INTERVAL_MS;
    if (!hasNext && now >= dueAt - PREPUBLISH_LEAD_MS) {
      plan.need = {
        kind: "pending",
        activatesAt: Math.max(dueAt, now + PREPUBLISH_LEAD_MS),
      };
    }
  }

  return plan;
}
