import { ConvexError } from "convex/values";
import { describe, expect, it } from "vitest";
import { formatMfaError, parseConvexError } from "./mfaHelpers";

describe("mfaHelpers", () => {
  it("parses ConvexError with code, message and retryAfter", () => {
    const err = new ConvexError({
      code: "RATE_LIMITED",
      message: "Muitas tentativas. Tente de novo em 42s.",
      retryAfter: 42,
    });
    expect(parseConvexError(err)).toEqual({
      code: "RATE_LIMITED",
      message: "Muitas tentativas. Tente de novo em 42s.",
      retryAfter: 42,
    });
  });

  it("formats RATE_LIMITED with retryAfter in seconds", () => {
    const err = new ConvexError({
      code: "RATE_LIMITED",
      message: "Muitas tentativas.",
      retryAfter: 120,
    });
    expect(formatMfaError(err)).toEqual({
      message: "Muitas tentativas. Tente novamente em 120s.",
      retryAfter: 120,
    });
  });

  it("formats MFA_INVALID_CODE and MFA_ENROLLMENT_EXPIRED", () => {
    expect(formatMfaError(new ConvexError({ code: "MFA_INVALID_CODE", message: "bad" }))).toEqual(
      {
        message: "Código inválido. Confira o aplicativo autenticador ou o código de recuperação.",
      },
    );
    expect(
      formatMfaError(new ConvexError({ code: "MFA_ENROLLMENT_EXPIRED", message: "expired" })),
    ).toEqual({
      message: "O cadastro venceu. Gere um novo QR code para continuar.",
    });
  });
});
