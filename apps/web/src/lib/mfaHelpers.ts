import { ConvexError } from "convex/values";

export type ParsedConvexError = {
  code?: string;
  message: string;
  retryAfter?: number;
};

export function parseConvexError(err: unknown): ParsedConvexError {
  if (err instanceof ConvexError) {
    const data = err.data as {
      code?: unknown;
      message?: unknown;
      retryAfter?: unknown;
    } | null;
    const code = typeof data?.code === "string" ? data.code : undefined;
    const retryAfter = typeof data?.retryAfter === "number" ? data.retryAfter : undefined;
    const message =
      typeof data?.message === "string" && data.message.length > 0
        ? data.message
        : code
          ? `Erro: ${code}`
          : "Ocorreu um erro inesperado.";
    return { code, message, retryAfter };
  }
  if (err instanceof Error && err.message) {
    return { message: err.message };
  }
  return { message: "Ocorreu um erro inesperado." };
}

export function formatMfaError(err: unknown): { message: string; retryAfter?: number } {
  const parsed = parseConvexError(err);
  switch (parsed.code) {
    case "RATE_LIMITED": {
      const retryAfter = parsed.retryAfter ?? 60;
      return {
        message: `Muitas tentativas. Tente novamente em ${retryAfter}s.`,
        retryAfter,
      };
    }
    case "MFA_INVALID_CODE":
      return {
        message:
          "Código inválido. Confira o aplicativo autenticador ou o código de recuperação.",
      };
    case "MFA_ENROLLMENT_EXPIRED":
      return {
        message: "O cadastro venceu. Gere um novo QR code para continuar.",
      };
    case "MFA_NO_ENROLLMENT":
      return {
        message: "Nenhum cadastro de MFA em andamento. Gere um novo QR code.",
      };
    case "MFA_ALREADY_ENABLED":
      return {
        message: "A verificação em duas etapas já está ativa nesta conta.",
      };
    case "MFA_DISABLED":
      return {
        message: "A verificação em duas etapas está desligada para a sua conta.",
      };
    case "MFA_NOT_PENDING":
      return {
        message: "Esta sessão não está aguardando verificação MFA.",
      };
    default:
      return { message: parsed.message };
  }
}

export async function copyToClipboard(text: string): Promise<boolean> {
  if (typeof navigator === "undefined" || !navigator.clipboard?.writeText) {
    return false;
  }
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export function downloadBackupCodes(codes: string[], filename = "gatekey-backup-codes.txt"): void {
  const content = [
    "GateKey — Códigos de recuperação (backup codes)",
    "Cada código só pode ser usado uma vez. Guarde em local seguro.",
    "",
    ...codes,
    "",
  ].join("\n");
  const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}
