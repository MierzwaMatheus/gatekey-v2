import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("./theme.css", import.meta.url), "utf8");

describe("theme.css", () => {
  it("personaliza as barras de rolagem: finas, na cor da marca e com trilho transparente", () => {
    expect(css).toMatch(/scrollbar-width:\s*thin/);
    expect(css).toMatch(/scrollbar-color:[^;]*--gk-brand-color[^;]*transparent/);
    expect(css).toMatch(/::-webkit-scrollbar-thumb/);
  });
});
