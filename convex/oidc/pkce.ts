// PKCE S256 (RFC 7636). Verifier tem entre 43 e 128 caracteres unreserved.

const VERIFIER_PATTERN = /^[A-Za-z0-9\-._~]{43,128}$/;

function toBase64Url(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export async function computeS256Challenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return toBase64Url(new Uint8Array(digest));
}

export async function verifyPkceS256(
  verifier: string,
  expectedChallenge: string,
): Promise<boolean> {
  if (!VERIFIER_PATTERN.test(verifier) || !expectedChallenge) return false;
  const computed = await computeS256Challenge(verifier);
  return timingSafeEqual(computed, expectedChallenge);
}
