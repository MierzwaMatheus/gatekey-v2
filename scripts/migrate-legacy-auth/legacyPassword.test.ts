// A senha do login antigo (Convex Auth 0.0.x, lucia Scrypt) tem de continuar valendo no GateKey.
import { scryptSync } from "node:crypto";
import { verifyPassword } from "password-hash-wasm/scrypt";
import { describe, expect, test } from "vitest";
import { isBcrypt, luciaScryptToPHC } from "./legacyPassword";

/** Como o lucia `Scrypt` gera o hash: sal em hex usado como texto, N=16384, r=16, p=1, 64 bytes. */
function luciaHash(password: string, saltHex: string): string {
  const key = scryptSync(password.normalize("NFKC"), Buffer.from(saltHex, "utf8"), 64, {
    N: 16384,
    r: 16,
    p: 1,
    maxmem: 128 * 16384 * 16 * 2,
  });
  return `${saltHex}:${key.toString("hex")}`;
}

describe("senha do login antigo", () => {
  const legacy = luciaHash("senha-antiga-123", "0123456789abcdef0123456789abcdef");

  test("convertida, aceita a senha original e recusa outra", async () => {
    const phc = await luciaScryptToPHC(legacy);
    expect(phc.startsWith("$scrypt$ln=14,r=16,p=1$")).toBe(true);
    expect(await verifyPassword("senha-antiga-123", phc)).toBe(true);
    expect(await verifyPassword("outra-senha", phc)).toBe(false);
  });

  test("recusa formato que não é do login antigo", async () => {
    await expect(luciaScryptToPHC("$argon2id$v=19$...")).rejects.toThrow();
  });
});

test("reconhece o bcrypt do Supabase e não confunde com o lucia Scrypt", () => {
  expect(isBcrypt(`$2a$10$${"a".repeat(53)}`)).toBe(true);
  expect(isBcrypt(`$2a$10$${"a".repeat(20)}`)).toBe(false);
  expect(isBcrypt(`${"0".repeat(32)}:${"0".repeat(128)}`)).toBe(false);
});
