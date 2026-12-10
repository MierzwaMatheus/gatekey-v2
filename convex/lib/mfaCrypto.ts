// Cifra do segredo TOTP em repouso: AES-256-GCM com chave própria (não a do
// chaveiro), IV aleatório e o userId como AAD. Chamado só de actions.
import { base64url } from "jose";
import { loadAesGcmKeyFromEnv } from "./aesKey";

export const MFA_KEY_ENV = "GATEKEY_MFA_ENCRYPTION_KEY";

export type EncryptedTotpSecret = {
  /** Nonce de 96 bits, base64url. */
  iv: string;
  /** Segredo cifrado + tag, base64url. */
  ciphertext: string;
};

const encoder = new TextEncoder();

export async function encryptTotpSecret(
  userId: string,
  secret: Uint8Array,
): Promise<EncryptedTotpSecret> {
  const key = await loadAesGcmKeyFromEnv(MFA_KEY_ENV);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: encoder.encode(userId) },
    key,
    secret as Uint8Array<ArrayBuffer>,
  );
  return { iv: base64url.encode(iv), ciphertext: base64url.encode(new Uint8Array(ciphertext)) };
}

export async function decryptTotpSecret(
  userId: string,
  sealed: EncryptedTotpSecret,
): Promise<Uint8Array> {
  const key = await loadAesGcmKeyFromEnv(MFA_KEY_ENV);
  const plaintext = await crypto.subtle.decrypt(
    {
      name: "AES-GCM",
      iv: base64url.decode(sealed.iv) as Uint8Array<ArrayBuffer>,
      additionalData: encoder.encode(userId),
    },
    key,
    base64url.decode(sealed.ciphertext) as Uint8Array<ArrayBuffer>,
  );
  return new Uint8Array(plaintext);
}
