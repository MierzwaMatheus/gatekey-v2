// Secret de client confidencial. Gerar só em action (crypto aleatório de verdade);
// o banco guarda apenas o hash. SHA-256 basta: o secret tem 256 bits de entropia,
// não é senha humana, então KDF lento não acrescenta segurança.

function base64url(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function generateClientSecret(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return base64url(bytes);
}

export async function hashClientSecret(secret: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret));
  return base64url(new Uint8Array(digest));
}

/** Comparação em tempo constante sobre os hashes. */
export async function verifyClientSecret(secret: string, expectedHash: string): Promise<boolean> {
  if (!secret) return false;
  const actual = await hashClientSecret(secret);
  if (actual.length !== expectedHash.length) return false;
  let diff = 0;
  for (let i = 0; i < actual.length; i++) diff |= actual.charCodeAt(i) ^ expectedHash.charCodeAt(i);
  return diff === 0;
}
