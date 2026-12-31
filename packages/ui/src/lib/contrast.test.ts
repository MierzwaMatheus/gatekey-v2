import { describe, expect, it } from "vitest";
import { contrastRatio, loginPageColorWarnings, readableTextOn } from "./contrast";

describe("contraste", () => {
  it("lê hex, rgb e hsl; ignora o que não dá para medir", () => {
    expect(contrastRatio("#fff", "#000000")).toBeCloseTo(21, 1);
    expect(contrastRatio("rgb(255, 255, 255)", "hsl(0 0% 0%)")).toBeCloseTo(21, 1);
    expect(contrastRatio("var(--x)", "#000")).toBeNull();
    expect(contrastRatio("#00000080", "#fff")).toBeNull();
    expect(contrastRatio("rgb(0 0 0 / 50%)", "#fff")).toBeNull();
  });

  it("escolhe o texto que mais se lê sobre a cor", () => {
    expect(readableTextOn("#550910")).toBe("#ffffff");
    expect(readableTextOn("#facc15")).toBe("#0a0a0a");
    expect(readableTextOn("#b670f8")).toBe("#0a0a0a");
    expect(readableTextOn("var(--x)")).toBeNull();
  });

  it("avisa só sobre cores escolhidas que ficam ruins de ler", () => {
    expect(loginPageColorWarnings({ theme: "system", accentColor: "#550910" })).toEqual([]);
    expect(loginPageColorWarnings({ accentColor: "#550910", buttonFg: "#d2a350" })).toEqual([]);
    expect(loginPageColorWarnings({ accentColor: "#550910", buttonFg: "#111111" })).toEqual([
      expect.stringContaining("texto do botão principal"),
    ]);
    // Sem cor do botão, vale a cor primária da marca.
    expect(loginPageColorWarnings({ buttonFg: "#ffffff" }, "#facc15")).toHaveLength(1);
    // No tema do sistema, precisa servir no claro e no escuro.
    const both = loginPageColorWarnings({ theme: "system", secondaryButtonFg: "#ffffff" });
    expect(both).toEqual([expect.stringContaining("no tema claro")]);
    expect(loginPageColorWarnings({ theme: "dark", secondaryButtonBorder: "#550910" })).toEqual([
      expect.stringContaining("borda dos botões secundários"),
    ]);
    expect(
      loginPageColorWarnings({
        theme: "dark",
        cardBg: "#ffffff",
        pageBg: "#ffffff",
        secondaryButtonFg: "#111111",
      }),
    ).toEqual([]);
  });
});
