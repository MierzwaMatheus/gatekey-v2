import { ConvexError } from "convex/values";

export function formatError(err: unknown): string {
  if (err instanceof ConvexError) {
    const data = err.data as { code?: string; message?: string };
    if (data?.message) return data.message;
    if (data?.code) return `Erro: ${data.code}`;
  }
  if (err instanceof Error && err.message) {
    return err.message;
  }
  return "Ocorreu um erro inesperado.";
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
