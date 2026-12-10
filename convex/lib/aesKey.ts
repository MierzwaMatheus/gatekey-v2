import { base64url } from "jose";

/**
 * Lê uma chave AES-256-GCM de uma env: 32 bytes em base64url (ou base64 padrão).
 * Gere com `openssl rand -base64 32`.
 */
export async function loadAesGcmKeyFromEnv(envName: string): Promise<CryptoKey> {
  const raw = process.env[envName];
  if (!raw) {
    throw new Error(
      `${envName} não configurada: defina 32 bytes aleatórios em base64 (openssl rand -base64 32).`,
    );
  }
  let bytes: Uint8Array;
  try {
    bytes = base64url.decode(raw.trim().replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""));
  } catch {
    throw new Error(`${envName} inválida: não é base64.`);
  }
  if (bytes.length !== 32) {
    throw new Error(`${envName} inválida: precisa ter 32 bytes (AES-256), tem ${bytes.length}.`);
  }
  return await crypto.subtle.importKey(
    "raw",
    bytes as Uint8Array<ArrayBuffer>,
    { name: "AES-GCM" },
    false,
    ["encrypt", "decrypt"],
  );
}
