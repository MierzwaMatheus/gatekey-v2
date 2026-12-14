import { ConvexError } from "convex/values";
import { friendlyError } from "./friendlyErrors";

export type ParsedConvexError = {
  code?: string;
  message: string;
  retryAfter?: number;
};

export function parseConvexError(err: unknown): ParsedConvexError {
  const friendly = friendlyError(err, { fallback: "Ocorreu um erro inesperado." });
  const retryAfter = friendly.retryAfterSec;
  return {
    ...(friendly.code ? { code: friendly.code } : {}),
    message: friendly.message,
    ...(retryAfter !== undefined ? { retryAfter } : {}),
  };
}

export type MfaErrorView = {
  message: string;
  retryAfter?: number;
  /** MFA bloqueado: até quando (ms). */
  lockedUntil?: number;
  /** A sessão caiu: a pessoa precisa entrar com a senha de novo. */
  sessionEnded?: boolean;
};

function hourMinute(ts: number): string {
  return new Date(ts).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
}

export function formatMfaError(err: unknown): MfaErrorView {
  const parsed = parseConvexError(err);
  switch (parsed.code) {
    case "MFA_LOCKED": {
      const data = err instanceof ConvexError ? (err.data as { lockedUntil?: number }) : {};
      const lockedUntil = data.lockedUntil;
      const until = lockedUntil !== undefined ? ` até ${hourMinute(lockedUntil)}` : "";
      return {
        message: `Verificação bloqueada${until} por excesso de tentativas. Enviamos um e-mail explicando como recuperar o acesso.`,
        ...(lockedUntil !== undefined ? { lockedUntil } : {}),
      };
    }
    case "MFA_SESSION_ENDED":
      return { message: "Muitos códigos errados. Entre com a senha de novo.", sessionEnded: true };
    case "RATE_LIMITED": {
      const retryAfter = parsed.retryAfter ?? 60;
      return {
        message: `Muitas tentativas. Tente novamente em ${retryAfter}s.`,
        retryAfter,
      };
    }
    case "MFA_INVALID_CODE":
      return {
        message: "Código inválido. Confira o aplicativo autenticador ou o código de recuperação.",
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
