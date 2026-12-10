import { friendlyError } from "../../lib/friendlyErrors";

/** Texto de erro para toasts e formulários do painel (mapa central em pt-BR). */
export function formatError(err: unknown): string {
  return friendlyError(err, { fallback: "Ocorreu um erro inesperado." }).message;
}

export function formatTimestamp(ts?: number): string {
  if (!ts) return "—";
  return new Date(ts).toLocaleString("pt-BR", {
    dateStyle: "short",
    timeStyle: "short",
  });
}

export function splitLinesOrCommas(raw: string): string[] {
  return raw
    .split(/[\n,]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}
