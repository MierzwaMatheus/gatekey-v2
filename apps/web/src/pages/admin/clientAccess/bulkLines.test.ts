import { describe, expect, test } from "vitest";
import {
  applyDiff,
  diffLabel,
  diffOf,
  isEmptyDiff,
  matchEmails,
  parseEmails,
  type LineGrant,
} from "./bulkLines";

const base: LineGrant = {
  profile: "gerente",
  permissions: ["pedidos:read", "homologa"],
  dimensions: [{ dimension: "regional", entityId: "sul" }],
};
const permissions = [
  { key: "pedidos:read" },
  { key: "homologa" },
  { key: "edita", requires: "homologa" },
  { key: "exporta" },
];

describe("diffOf / applyDiff", () => {
  test("a linha guarda só a diferença e acompanha mudanças da base", () => {
    const edited: LineGrant = { ...base, permissions: ["pedidos:read", "exporta"] };
    const diff = diffOf(base, edited);
    expect(diff).toEqual({
      addPermissions: ["exporta"],
      removePermissions: ["homologa"],
    });
    // A base ganha "edita" (que exige "homologa"): a linha não tem homologa, então não leva edita.
    const novaBase = { ...base, permissions: ["pedidos:read", "homologa", "edita"] };
    expect(applyDiff(novaBase, diff, permissions).permissions).toEqual(["pedidos:read", "exporta"]);
    // Ganha uma permissão independente na base: a linha acompanha.
    expect(
      applyDiff({ ...base, permissions: ["pedidos:read", "homologa", "x"] }, diff, permissions)
        .permissions,
    ).toEqual(["pedidos:read", "exporta", "x"]);
  });

  test("entidade trocada na linha fica, mesmo se a base mudar", () => {
    const diff = diffOf(base, {
      ...base,
      dimensions: [{ dimension: "regional", entityId: "norte" }],
    });
    const out = applyDiff(
      { ...base, dimensions: [{ dimension: "regional", entityId: "leste" }] },
      diff,
      permissions,
    );
    expect(out.dimensions).toEqual([{ dimension: "regional", entityId: "norte" }]);
  });

  test("sem ajuste, a linha é a base", () => {
    const diff = diffOf(base, base);
    expect(isEmptyDiff(diff)).toBe(true);
    expect(applyDiff(base, diff, permissions)).toEqual(base);
  });
});

describe("diffLabel", () => {
  test("mostra só o que difere", () => {
    const diff = {
      addPermissions: ["exporta"],
      removePermissions: ["homologa", "pedidos:read"],
      dimensions: [{ dimension: "regional", entityId: "norte" }],
    };
    expect(diffLabel(diff, { permission: (k) => k, entity: () => "Norte" })).toBe(
      "−homologa −pedidos:read +exporta · Norte",
    );
  });
});

describe("e-mails colados", () => {
  test("separa por linha, vírgula ou espaço, normaliza e tira repetidos", () => {
    expect(parseEmails("Ana@X.com; bia@x.com\n ana@x.com,  lixo \tcaio@x.com")).toEqual([
      "ana@x.com",
      "bia@x.com",
      "caio@x.com",
    ]);
  });

  test("casa com as pessoas do tenant e lista os desconhecidos", () => {
    const people = [
      { key: "u1", email: "ana@x.com" },
      { key: "i1", email: "bia@x.com" },
    ];
    expect(matchEmails(["ana@x.com", "zeca@x.com", "bia@x.com"], people)).toEqual({
      matched: ["u1", "i1"],
      unknown: ["zeca@x.com"],
    });
  });
});
