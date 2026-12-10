import { describe, expect, test } from "vitest";
import {
  BACKUP_CODE_COUNT,
  generateBackupCodes,
  hashBackupCode,
  looksLikeBackupCode,
  normalizeBackupCode,
} from "./backupCodes";

describe("backup codes", () => {
  test("gera 10 códigos distintos no formato xxxxx-xxxxx, sem caracteres ambíguos", () => {
    const codes = generateBackupCodes();
    expect(BACKUP_CODE_COUNT).toBe(10);
    expect(codes).toHaveLength(10);
    expect(new Set(codes).size).toBe(10);
    for (const code of codes) {
      expect(code).toMatch(/^[a-z2-9]{5}-[a-z2-9]{5}$/);
      expect(code).not.toMatch(/[01ilo]/);
    }
  });

  test("normaliza caixa, espaços e hífen", () => {
    expect(normalizeBackupCode(" ABCDE-fghjk ")).toBe("abcdefghjk");
    expect(normalizeBackupCode("abcde fghjk")).toBe("abcdefghjk");
  });

  test("distingue backup code de código TOTP", () => {
    expect(looksLikeBackupCode("abcde-fghjk")).toBe(true);
    expect(looksLikeBackupCode("ABCDEFGHJK")).toBe(true);
    expect(looksLikeBackupCode("123456")).toBe(false);
    expect(looksLikeBackupCode("abc")).toBe(false);
  });

  test("hash é determinístico, ignora a formatação e depende do usuário", async () => {
    const a = await hashBackupCode("user1", "abcde-fghjk");
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(await hashBackupCode("user1", "ABCDE FGHJK")).toBe(a);
    expect(await hashBackupCode("user2", "abcde-fghjk")).not.toBe(a);
    expect(a).not.toContain("abcde");
  });
});
