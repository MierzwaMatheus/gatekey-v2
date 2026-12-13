import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(resolve(__dirname, "theme.css"), "utf8");

describe("theme.css", () => {
  it("personaliza as barras de rolagem: finas, na cor da marca e com trilho transparente", () => {
    expect(css).toMatch(/scrollbar-width:\s*thin/);
    expect(css).toMatch(/scrollbar-color:[^;]*--gk-brand-color[^;]*transparent/);
    expect(css).toMatch(/::-webkit-scrollbar-thumb/);
  });
});
