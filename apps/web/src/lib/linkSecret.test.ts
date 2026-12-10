import { describe, expect, test } from "vitest";
import { adoptLinkSecret, RECOVERY_SECRET_KEY } from "./linkSecret";

function memory() {
  const data = new Map<string, string>();
  return {
    data,
    setItem: (k: string, v: string) => void data.set(k, v),
  };
}

describe("chave do link de redefinição (#s=)", () => {
  test("guarda a chave onde o Convex Auth procura e avisa que adotou", () => {
    const storage = memory();
    const adopted = adoptLinkSecret(
      "#s=abc%2B123",
      "https://combative-horse-907.convex.cloud",
      storage,
    );
    expect(adopted).toBe(true);
    expect(storage.data.get(`${RECOVERY_SECRET_KEY}_httpscombativehorse907convexcloud`)).toBe(
      "abc+123",
    );
  });

  test("sem chave no link, não mexe em nada", () => {
    const storage = memory();
    expect(adoptLinkSecret("", "https://x.convex.cloud", storage)).toBe(false);
    expect(adoptLinkSecret("#outra=1", "https://x.convex.cloud", storage)).toBe(false);
    expect(storage.data.size).toBe(0);
  });
});
