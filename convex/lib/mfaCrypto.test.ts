import { afterEach, describe, expect, test, vi } from "vitest";
import { decryptTotpSecret, encryptTotpSecret, MFA_KEY_ENV } from "./mfaCrypto";

const KEY = "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8"; // 32 bytes base64url
const OTHER_KEY = "HxwbGhkYFxYVFBMSERAPDg0MCwoJCAcGBQQDAgEAAAA"; // outros 32 bytes
const SECRET = new Uint8Array(Array.from({ length: 20 }, (_, i) => i + 1));

afterEach(() => vi.unstubAllEnvs());

describe("cifra do segredo TOTP em repouso", () => {
  test("usa a env própria GATEKEY_MFA_ENCRYPTION_KEY", () => {
    expect(MFA_KEY_ENV).toBe("GATEKEY_MFA_ENCRYPTION_KEY");
  });

  test("cifra com AES-GCM e decifra de volta; o texto cifrado não contém o segredo", async () => {
    vi.stubEnv(MFA_KEY_ENV, KEY);
    const sealed = await encryptTotpSecret("user1", SECRET);
    expect(sealed.iv).toMatch(/^[A-Za-z0-9_-]{16}$/);
    expect(sealed.ciphertext).not.toContain(btoa(String.fromCharCode(...SECRET)));
    expect(await decryptTotpSecret("user1", sealed)).toEqual(SECRET);
  });

  test("IV novo a cada cifra", async () => {
    vi.stubEnv(MFA_KEY_ENV, KEY);
    const a = await encryptTotpSecret("user1", SECRET);
    const b = await encryptTotpSecret("user1", SECRET);
    expect(a.iv).not.toBe(b.iv);
    expect(a.ciphertext).not.toBe(b.ciphertext);
  });

  test("o userId é o AAD: segredo de um usuário não abre como de outro", async () => {
    vi.stubEnv(MFA_KEY_ENV, KEY);
    const sealed = await encryptTotpSecret("user1", SECRET);
    await expect(decryptTotpSecret("user2", sealed)).rejects.toThrow();
  });

  test("chave errada não abre", async () => {
    vi.stubEnv(MFA_KEY_ENV, KEY);
    const sealed = await encryptTotpSecret("user1", SECRET);
    vi.stubEnv(MFA_KEY_ENV, OTHER_KEY);
    await expect(decryptTotpSecret("user1", sealed)).rejects.toThrow();
  });

  test("sem a env, ou com tamanho errado, falha com mensagem clara", async () => {
    vi.stubEnv(MFA_KEY_ENV, "");
    await expect(encryptTotpSecret("user1", SECRET)).rejects.toThrow(MFA_KEY_ENV);
    vi.stubEnv(MFA_KEY_ENV, "AAECAwQF");
    await expect(encryptTotpSecret("user1", SECRET)).rejects.toThrow(/32 bytes/);
  });
});
