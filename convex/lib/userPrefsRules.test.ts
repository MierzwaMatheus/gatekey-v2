import { describe, expect, test } from "vitest";
import {
  effectivePrefs,
  normalizeAccentColor,
  normalizeDisplayName,
  prefsTargetFor,
} from "./userPrefsRules";

describe("normalizeDisplayName", () => {
  test("apara espaços e aceita de 1 a 80 caracteres", () => {
    expect(normalizeDisplayName("  Ana Souza ")).toBe("Ana Souza");
    expect(normalizeDisplayName("a".repeat(80))).toBe("a".repeat(80));
  });

  test("recusa vazio, longo demais ou com quebra de linha", () => {
    expect(() => normalizeDisplayName("   ")).toThrow(/nome/i);
    expect(() => normalizeDisplayName("a".repeat(81))).toThrow(/80/);
    expect(() => normalizeDisplayName("Ana\nSouza")).toThrow(/nome/i);
  });
});

describe("normalizeAccentColor", () => {
  test("aceita #rrggbb e devolve em minúsculas", () => {
    expect(normalizeAccentColor("#B670F8")).toBe("#b670f8");
  });

  test("recusa formatos fora de #rrggbb", () => {
    for (const bad of ["B670F8", "#abc", "#gggggg", "red", "#b670f8ff"]) {
      expect(() => normalizeAccentColor(bad)).toThrow(/cor/i);
    }
  });
});

describe("prefsTargetFor (onde gravar conforme userPrefsMode)", () => {
  test("shared grava no global, own grava no client, off recusa", () => {
    expect(prefsTargetFor("shared")).toBe("global");
    expect(prefsTargetFor("own")).toBe("client");
    expect(() => prefsTargetFor("off")).toThrow(/desligad/i);
  });
});

describe("effectivePrefs", () => {
  const global = {
    name: "Ana",
    photoStorageId: "s1",
    theme: "dark" as const,
    accentColor: "#111111",
  };
  const own = { name: "Ana (loja)", theme: "light" as const };

  test("shared usa só o global", () => {
    expect(effectivePrefs("shared", global, own)).toEqual(global);
  });

  test("own usa o do client e cai no global no que faltar", () => {
    expect(effectivePrefs("own", global, own)).toEqual({
      name: "Ana (loja)",
      photoStorageId: "s1",
      theme: "light",
      accentColor: "#111111",
    });
  });

  test("off não devolve tema nem cor (o app não usa prefs), mas mantém nome e foto globais", () => {
    expect(effectivePrefs("off", global, own)).toEqual({ name: "Ana", photoStorageId: "s1" });
  });

  test("sem nada gravado devolve objeto vazio", () => {
    expect(effectivePrefs("shared", null, null)).toEqual({});
  });
});
