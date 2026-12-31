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

  it("no tema claro (fixo ou do sistema), o logo da mmlo escurece para aparecer", () => {
    expect(css.match(/--gk-logo-filter:\s*invert\(1\) hue-rotate\(180deg\)/g)).toHaveLength(2);
    expect(css).toMatch(/\[data-gk-auth="footer"\] img\[alt="mmlo"\]/);
  });
});
