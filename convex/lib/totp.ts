// TOTP puro (RFC 6238 sobre HOTP da RFC 4226): HMAC-SHA-1, 6 dígitos, passo de 30 s.
// Só WebCrypto: roda no runtime padrão do Convex, mas é assíncrono e usa
// aleatoriedade, então é chamado a partir de actions.

export const TOTP_PERIOD_MS = 30_000;
export const TOTP_DIGITS = 6;
/** Passos aceitos antes e depois do atual (tolera relógio do celular adiantado/atrasado). */
export const TOTP_WINDOW = 1;
export const TOTP_SECRET_BYTES = 20;

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function base32Encode(bytes: Uint8Array): string {
  let out = "";
  let buffer = 0;
  let bits = 0;
  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(buffer >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += ALPHABET[(buffer << (5 - bits)) & 31];
  return out;
}

export function base32Decode(input: string): Uint8Array {
  const clean = input.toUpperCase().replace(/[\s=]/g, "");
  const out: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (const char of clean) {
    const value = ALPHABET.indexOf(char);
    if (value < 0) throw new Error("Base32 inválido.");
    buffer = ((buffer << 5) | value) & 0xffff;
    bits += 5;
    if (bits >= 8) {
      out.push((buffer >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return new Uint8Array(out);
}

export function generateTotpSecret(): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(TOTP_SECRET_BYTES));
}

export function totpStep(nowMs: number): number {
  return Math.floor(nowMs / TOTP_PERIOD_MS);
}

/** Código HOTP do passo `step` (contador de 8 bytes big-endian). */
export async function totpAt(secret: Uint8Array, step: number): Promise<string> {
  const counter = new Uint8Array(8);
  let value = step;
  for (let i = 7; i >= 0; i--) {
    counter[i] = value % 256;
    value = Math.floor(value / 256);
  }
  const key = await crypto.subtle.importKey(
    "raw",
    secret as Uint8Array<ArrayBuffer>,
    { name: "HMAC", hash: "SHA-1" },
    false,
    ["sign"],
  );
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, counter));
  const offset = mac[mac.length - 1]! & 0x0f;
  const binary =
    ((mac[offset]! & 0x7f) << 24) |
    (mac[offset + 1]! << 16) |
    (mac[offset + 2]! << 8) |
    mac[offset + 3]!;
  return String(binary % 10 ** TOTP_DIGITS).padStart(TOTP_DIGITS, "0");
}

/** Normaliza o que a pessoa digitou: tira espaços e hífens. */
export function normalizeTotpCode(code: string): string {
  return code.replace(/[\s-]/g, "");
}

export function looksLikeTotpCode(code: string): boolean {
  return new RegExp(`^\\d{${TOTP_DIGITS}}$`).test(normalizeTotpCode(code));
}

/**
 * Procura o passo (dentro da janela ±1) cujo código bate. Devolve o passo, para o
 * chamador barrar replay (só aceita passo maior que o último usado), ou `null`.
 */
export async function matchTotpStep(
  secret: Uint8Array,
  code: string,
  nowMs: number,
): Promise<number | null> {
  const normalized = normalizeTotpCode(code);
  if (!looksLikeTotpCode(normalized)) return null;
  const current = totpStep(nowMs);
  let match: number | null = null;
  // Percorre a janela inteira mesmo depois de achar, para não vazar tempo.
  for (let delta = -TOTP_WINDOW; delta <= TOTP_WINDOW; delta++) {
    const candidate = await totpAt(secret, current + delta);
    if (constantTimeEqual(candidate, normalized) && match === null) match = current + delta;
  }
  return match;
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** Key Uri Format (Google Authenticator): o QR code é esta string. */
export function buildOtpauthUri(args: {
  issuer: string;
  account: string;
  secretBase32: string;
}): string {
  const label = `${encodeURIComponent(args.issuer)}:${encodeURIComponent(args.account)}`;
  const params = new URLSearchParams({
    secret: args.secretBase32,
    issuer: args.issuer,
    algorithm: "SHA1",
    digits: String(TOTP_DIGITS),
    period: String(TOTP_PERIOD_MS / 1000),
  });
  return `otpauth://totp/${label}?${params.toString()}`;
}
