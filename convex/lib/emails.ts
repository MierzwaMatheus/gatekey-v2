import { fail } from "./errors";

// Checagem só de forma: a posse do e-mail se prova no aceite do convite/login.
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** E-mail em minúsculas, sem espaços nas pontas. Recusa o que nem tem forma de e-mail. */
export function normalizeEmail(email: string): string {
  const normalized = email.trim().toLowerCase();
  if (!EMAIL.test(normalized)) fail("INVALID_EMAIL", `E-mail "${email}" inválido.`);
  return normalized;
}
