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
  scopes: ["pedidos:read"],
  modifiers: ["homologa"],
  dimensions: [{ dimension: "regional", entityId: "sul" }],
};
const modifiers = [{ key: "homologa" }, { key: "edita", requires: "homologa" }, { key: "exporta" }];

describe("diffOf / applyDiff", () => {
  test("a linha guarda só a diferença e acompanha mudanças da base", () => {
    const edited: LineGrant = { ...base, modifiers: ["exporta"] };
    const diff = diffOf(base, edited);
    expect(diff).toEqual({
      addModifiers: ["exporta"],
      removeModifiers: ["homologa"],
      addScopes: [],
      removeScopes: [],
    });
    // A base ganha "edita" (que exige "homologa"): a linha não tem homologa, então não leva edita.
    const novaBase = { ...base, modifiers: ["homologa", "edita"] };
    expect(applyDiff(novaBase, diff, modifiers).modifiers).toEqual(["exporta"]);
    // Ganha um escopo na base: a linha acompanha.
    expect(applyDiff({ ...base, scopes: ["pedidos:read", "x"] }, diff, modifiers).scopes).toEqual([
      "pedidos:read",
      "x",
    ]);
  });

  test("entidade trocada na linha fica, mesmo se a base mudar", () => {
    const diff = diffOf(base, {
      ...base,
      dimensions: [{ dimension: "regional", entityId: "norte" }],
    });
    const out = applyDiff(
      { ...base, dimensions: [{ dimension: "regional", entityId: "leste" }] },
      diff,
      modifiers,
    );
    expect(out.dimensions).toEqual([{ dimension: "regional", entityId: "norte" }]);
  });

  test("sem ajuste, a linha é a base", () => {
    const diff = diffOf(base, base);
    expect(isEmptyDiff(diff)).toBe(true);
    expect(applyDiff(base, diff, modifiers)).toEqual(base);
  });
});

describe("diffLabel", () => {
  test("mostra só o que difere", () => {
    const diff = {
      addModifiers: ["exporta"],
      removeModifiers: ["homologa"],
      addScopes: [],
      removeScopes: ["pedidos:read"],
      dimensions: [{ dimension: "regional", entityId: "norte" }],
    };
    expect(diffLabel(diff, { modifier: (k) => k, scope: (k) => k, entity: () => "Norte" })).toBe(
      "−homologa +exporta · −pedidos:read · Norte",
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
