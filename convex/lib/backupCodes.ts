// Backup codes: 10 códigos de uso único, mostrados uma vez e guardados só como hash.
import { base64url } from "jose";

export const BACKUP_CODE_COUNT = 10;
const CODE_LENGTH = 10;
/** Sem 0/o, 1/i/l: o código é digitado à mão. 31 símbolos, ~49 bits por código. */
const ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";

function randomCode(): string {
  let out = "";
  while (out.length < CODE_LENGTH) {
    const [byte] = crypto.getRandomValues(new Uint8Array(1));
    // Rejeição para não enviesar: 248 = 31 * 8.
    if (byte! < 248) out += ALPHABET[byte! % ALPHABET.length];
  }
  return `${out.slice(0, 5)}-${out.slice(5)}`;
}

export function generateBackupCodes(count = BACKUP_CODE_COUNT): string[] {
  const codes = new Set<string>();
  while (codes.size < count) codes.add(randomCode());
  return [...codes];
}

export function normalizeBackupCode(code: string): string {
  return code.toLowerCase().replace(/[\s-]/g, "");
}

export function looksLikeBackupCode(code: string): boolean {
  return new RegExp(`^[${ALPHABET}]{${CODE_LENGTH}}$`).test(normalizeBackupCode(code));
}

/**
 * SHA-256 de `userId:código` em base64url. Sem KDF: o código tem ~49 bits aleatórios
 * e a tentativa online passa pelo rate limit; o userId evita uma tabela única para todos.
 */
export async function hashBackupCode(userId: string, code: string): Promise<string> {
  const data = new TextEncoder().encode(`${userId}:${normalizeBackupCode(code)}`);
  return base64url.encode(new Uint8Array(await crypto.subtle.digest("SHA-256", data)));
}
