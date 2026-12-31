// Contraste de cores (WCAG). Sem dependências: usado na tela, no painel e no servidor (MCP).

type Rgb = [number, number, number];

const WHITE = "#ffffff";
const BLACK = "#0a0a0a";
/** Cor de botão quando o app não define nenhuma (roxo do GateKey). */
export const DEFAULT_BUTTON_COLOR = "#b670f8";

/** Fundos em que os botões aparecem, por tema (mesmos valores de `theme.css`). */
const THEME_BACKGROUNDS = {
  gatekey: { card: "#0a0a0a", page: "#141414" },
  light: { card: "#ffffff", page: "#f7f6f3" },
  dark: { card: "#1b1b1b", page: "#121212" },
} as const;

/** `null` quando a cor não é opaca ou usa um formato que não dá para medir aqui. */
function parseColor(raw: string): Rgb | null {
  const value = raw.trim().toLowerCase();
  const hex = /^#([0-9a-f]{3,8})$/.exec(value)?.[1];
  if (hex) {
    const full = hex.length <= 4 ? [...hex].map((c) => c + c).join("") : hex;
    if (full.length !== 6 && full.length !== 8) return null;
    if (full.length === 8 && full.slice(6) !== "ff") return null;
    return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16)) as Rgb;
  }
  const fn = /^(rgb|hsl)a?\(([^)]+)\)$/.exec(value);
  if (!fn) return null;
  const parts = fn[2]!.split(/[\s,/]+/).filter(Boolean);
  const alpha = parts[3];
  if (parts.length < 3 || parts.length > 4) return null;
  if (alpha !== undefined && alpha !== "1" && alpha !== "100%") return null;
  const nums = parts.slice(0, 3).map((p) => Number(p.replace(/(%|deg)$/, "")));
  if (nums.some((n) => !Number.isFinite(n))) return null;
  const [a, b, c] = nums as Rgb;
  if (fn[1] === "rgb") {
    const scale = (n: number, i: number) => (parts[i]!.endsWith("%") ? n * 2.55 : n);
    return [scale(a, 0), scale(b, 1), scale(c, 2)];
  }
  const s = b / 100;
  const l = c / 100;
  const channel = (n: number) => {
    const k = (((n + a / 30) % 12) + 12) % 12;
    return 255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)));
  };
  return [channel(0), channel(8), channel(4)];
}

function luminance(rgb: Rgb): number {
  const [r, g, b] = rgb.map((v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(a: string, b: string): number | null {
  const first = parseColor(a);
  const second = parseColor(b);
  if (!first || !second) return null;
  const [x, y] = [luminance(first), luminance(second)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** Branco ou preto: o que mais se lê sobre `background`. */
export function readableTextOn(background: string): string | null {
  const white = contrastRatio(WHITE, background);
  const black = contrastRatio(BLACK, background);
  if (white === null || black === null) return null;
  return white >= black ? WHITE : BLACK;
}

export type LoginPageColors = {
  theme?: "gatekey" | "light" | "dark" | "system";
  pageBg?: string;
  cardBg?: string;
  accentColor?: string;
  buttonFg?: string;
  secondaryButtonFg?: string;
  secondaryButtonBorder?: string;
};

/** Avisos (não bloqueiam) sobre cores de botão escolhidas que ficam difíceis de ler. */
export function loginPageColorWarnings(colors: LoginPageColors, primaryColor?: string): string[] {
  const warnings: string[] = [];
  const check = (what: string, color: string | undefined, bg: string, min: number, on = "") => {
    const ratio = color?.trim() ? contrastRatio(color, bg) : null;
    if (ratio === null || ratio >= min) return;
    const message = `Difícil de ler: ${what}${on} (contraste ${ratio.toFixed(1).replace(".", ",")}; o recomendado é ${String(min).replace(".", ",")}).`;
    warnings.push(message);
  };

  const button = colors.accentColor?.trim() || primaryColor?.trim() || DEFAULT_BUTTON_COLOR;
  check("texto do botão principal", colors.buttonFg, button, 4.5);

  const theme = colors.theme ?? "gatekey";
  const themes = theme === "system" ? (["light", "dark"] as const) : ([theme] as const);
  for (const name of themes) {
    const on = theme === "system" ? ` no tema ${name === "light" ? "claro" : "escuro"}` : "";
    // Os botões ficam no card ou, em duas colunas no computador, direto na página: vale o pior.
    const backgrounds = [
      colors.cardBg?.trim() || THEME_BACKGROUNDS[name].card,
      colors.pageBg?.trim() || THEME_BACKGROUNDS[name].page,
    ];
    const worst = (color?: string) =>
      backgrounds.reduce((a, b) =>
        (contrastRatio(color ?? "", a) ?? 99) <= (contrastRatio(color ?? "", b) ?? 99) ? a : b,
      );
    const { secondaryButtonFg: fg, secondaryButtonBorder: border } = colors;
    check("texto dos botões secundários", fg, worst(fg), 4.5, on);
    check("borda dos botões secundários", border, worst(border), 3, on);
  }
  return [...new Set(warnings)];
}
