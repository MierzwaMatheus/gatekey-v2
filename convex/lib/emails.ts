import { fail } from "./errors";

// Checagem só de forma: a posse do e-mail se prova no aceite do convite/login.
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Forma de comparar e-mails, sem conferir se parece um e-mail (nunca lança). */
export function foldEmail(email: string): string {
  return email.trim().toLowerCase().normalize("NFC");
}

/**
 * E-mail em minúsculas, NFC, sem espaços nas pontas (a mesma forma que o componente
 * de e-mail do Convex Auth usa para comparar). Recusa o que nem tem forma de e-mail.
 */
export function normalizeEmail(email: string): string {
  const normalized = foldEmail(email);
  if (!EMAIL.test(normalized)) fail("INVALID_EMAIL", `E-mail "${email}" inválido.`);
  return normalized;
}
