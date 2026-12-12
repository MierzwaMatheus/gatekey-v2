import { describe, expect, it } from "vitest";
import { sanitizeCustomCss, sanitizeCustomHtml } from "./sanitizeAuthCustom";

describe("sanitizeCustomCss", () => {
  it("preserva CSS legítimo e remove tentativas de escapar de <style> ou @import", () => {
    const css = `
      @import url("https://evil.test/steal.css");
      [data-gk-auth="panel"] { background: #550910; }
      </style><script>alert(1)</script>
    `;
    const out = sanitizeCustomCss(css);
    expect(out).toContain('[data-gk-auth="panel"]');
    expect(out).not.toMatch(/@import/i);
    expect(out).not.toMatch(/<\/style/i);
  });
});

describe("sanitizeCustomHtml", () => {
  it("mantém estrutura HTML/SVG segura e remove scripts, iframes e handlers on*", () => {
    const html = `
      <div class="hero" onclick="alert(1)">
        <h2>Oficina Ramirez</h2>
        <img src="https://ramirez.test/logo.svg" alt="Ramirez" onerror="alert(2)" />
        <a href="javascript:alert(3)">evil</a>
        <a href="https://ramirez.test" target="_blank">site</a>
        <script>alert(4)</script>
        <iframe src="https://evil.test"></iframe>
      </div>
    `;
    const out = sanitizeCustomHtml(html);
    expect(out).toContain("Oficina Ramirez");
    expect(out).toContain('src="https://ramirez.test/logo.svg"');
    expect(out).toContain('rel="noopener noreferrer"');
    expect(out).not.toContain("onclick");
    expect(out).not.toContain("onerror");
    expect(out).not.toContain("javascript:");
    expect(out).not.toContain("<script");
    expect(out).not.toContain("<iframe");
  });
});
