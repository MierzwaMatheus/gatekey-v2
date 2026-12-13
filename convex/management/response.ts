import { ConvexError } from "convex/values";
import { RateLimitError } from "../rateLimit";

const BASE_HEADERS: Record<string, string> = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
};

export function apiJson(body: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...BASE_HEADERS, ...extra } });
}

/** Erro padronizado da Management API: `{ error, message }`. */
export function apiError(
  status: number,
  error: string,
  message: string,
  extra: Record<string, string> = {},
): Response {
  return apiJson({ error, message }, status, extra);
}

/** Código de domínio → status HTTP. O que não está aqui é erro de pedido (400). */
const STATUS_BY_CODE: Record<string, number> = {
  NOT_FOUND: 404,
  INVITE_NOT_FOUND: 404,
  CLIENT_DISABLED: 403,
  ENTITY_TYPE_TAKEN: 409,
  EXTERNAL_ID_TAKEN: 409,
  ENTITY_NAME_TAKEN: 409,
  DUPLICATE_GRANT: 409,
  EXCLUSIVE_CONFLICT: 409,
  LAST_HOLDER: 409,
  DUPLICATE_INVITE: 409,
  INVITE_NOT_PENDING: 409,
  ENTITY_HAS_CHILDREN: 409,
  ENTITY_IN_USE: 409,
};

/** Converte qualquer exceção numa resposta padronizada, sem vazar detalhe interno. */
export function errorResponse(err: unknown): Response {
  if (err instanceof RateLimitError) {
    return apiError(429, "rate_limited", err.data.message, {
      "Retry-After": String(err.data.retryAfter),
    });
  }
  if (err instanceof ConvexError) {
    const data = err.data as { code?: unknown; message?: unknown } | string;
    if (typeof data === "object" && data !== null && typeof data.code === "string") {
      const status = STATUS_BY_CODE[data.code] ?? 400;
      const message = typeof data.message === "string" ? data.message : data.code;
      return apiError(status, data.code.toLowerCase(), message);
    }
  }
  const text = err instanceof Error ? err.message : "";
  if (/ArgumentValidationError|Validator error|InvalidCursor|Invalid cursor/i.test(text)) {
    return apiError(400, "invalid_request", "Algum campo ou cursor está num formato inválido.");
  }
  console.error("management api: erro inesperado", err);
  return apiError(500, "internal_error", "Erro interno.");
}
