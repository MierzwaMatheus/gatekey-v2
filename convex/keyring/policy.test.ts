import { describe, expect, test } from "vitest";
import {
  DAY_MS,
  OVERLAP_MS,
  PREPUBLISH_LEAD_MS,
  ROTATION_INTERVAL_MS,
  planLifecycle,
  type KeyState,
} from "./policy";

const T0 = Date.UTC(2027, 0, 1);

function active(id: string, activatedAt: number): KeyState {
  return { id, status: "active", activatesAt: activatedAt, activatedAt };
}

describe("constantes", () => {
  test("rotação de 90 dias e sobreposição cobre o refresh máximo de 30 dias", () => {
    expect(ROTATION_INTERVAL_MS).toBe(90 * DAY_MS);
    expect(OVERLAP_MS).toBeGreaterThanOrEqual(30 * DAY_MS);
    expect(PREPUBLISH_LEAD_MS).toBeGreaterThanOrEqual(DAY_MS);
  });
});

describe("planLifecycle", () => {
  test("sem chave nenhuma pede bootstrap de uma ativa", () => {
    expect(planLifecycle([], T0)).toEqual({
      promote: [],
      demote: [],
      retire: [],
      need: { kind: "active" },
    });
  });

  test("ativa nova não pede nada", () => {
    const plan = planLifecycle([active("a", T0)], T0 + DAY_MS);
    expect(plan.need).toBeNull();
    expect(plan.promote).toEqual([]);
  });

  test("perto dos 90 dias pede a próxima chave, publicada antes de assinar", () => {
    const now = T0 + ROTATION_INTERVAL_MS - PREPUBLISH_LEAD_MS;
    const plan = planLifecycle([active("a", T0)], now);
    expect(plan.need).toEqual({
      kind: "pending",
      activatesAt: T0 + ROTATION_INTERVAL_MS,
    });
  });

  test("cron atrasado: a próxima ainda fica publicada pelo tempo mínimo antes de assinar", () => {
    const now = T0 + ROTATION_INTERVAL_MS + 10 * DAY_MS;
    const plan = planLifecycle([active("a", T0)], now);
    expect(plan.need).toEqual({
      kind: "pending",
      activatesAt: now + PREPUBLISH_LEAD_MS,
    });
  });

  test("com próxima já publicada, não pede outra", () => {
    const now = T0 + ROTATION_INTERVAL_MS - DAY_MS;
    const plan = planLifecycle(
      [
        active("a", T0),
        {
          id: "b",
          status: "pending",
          activatesAt: T0 + ROTATION_INTERVAL_MS,
        },
      ],
      now,
    );
    expect(plan).toEqual({ promote: [], demote: [], retire: [], need: null });
  });

  test("na data da próxima: promove a pendente e manda a ativa para sobreposição", () => {
    const now = T0 + ROTATION_INTERVAL_MS;
    const plan = planLifecycle(
      [active("a", T0), { id: "b", status: "pending", activatesAt: now }],
      now,
    );
    expect(plan.promote).toEqual(["b"]);
    expect(plan.demote).toEqual([{ id: "a", retiresAt: now + OVERLAP_MS }]);
    expect(plan.need).toBeNull();
  });

  test("aposenta a chave em sobreposição quando passa do prazo", () => {
    const now = T0 + 200 * DAY_MS;
    const plan = planLifecycle(
      [
        active("b", now - 40 * DAY_MS),
        {
          id: "a",
          status: "overlap",
          activatesAt: T0,
          activatedAt: T0,
          retiresAt: now,
        },
        {
          id: "z",
          status: "overlap",
          activatesAt: T0,
          activatedAt: T0,
          retiresAt: now + 1,
        },
      ],
      now,
    );
    expect(plan.retire).toEqual(["a"]);
  });

  test("sem ativa mas com pendente: promove a pendente na hora", () => {
    const plan = planLifecycle([{ id: "b", status: "pending", activatesAt: T0 + 5 * DAY_MS }], T0);
    expect(plan.promote).toEqual(["b"]);
    expect(plan.need).toBeNull();
  });

  test("duas ativas (corrida): fica a mais recente, a outra vai para sobreposição", () => {
    const plan = planLifecycle([active("old", T0), active("new", T0 + 1000)], T0 + 2000);
    expect(plan.demote).toEqual([{ id: "old", retiresAt: T0 + 2000 + OVERLAP_MS }]);
    expect(plan.promote).toEqual([]);
  });

  test("aposentadas são ignoradas", () => {
    const plan = planLifecycle(
      [
        active("a", T0),
        {
          id: "r",
          status: "retired",
          activatesAt: 0,
          activatedAt: 0,
          retiresAt: 1,
        },
      ],
      T0,
    );
    expect(plan).toEqual({ promote: [], demote: [], retire: [], need: null });
  });
});
