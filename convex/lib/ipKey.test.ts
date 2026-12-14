import { describe, expect, test } from "vitest";
import { ipRateKey } from "./ipKey";

describe("ipRateKey", () => {
  test("IPv4 fica como está", () => {
    expect(ipRateKey("203.0.113.7")).toBe("203.0.113.7");
  });

  test("IPv6 vira a rede /64: endereços da mesma rede contam como um só", () => {
    expect(ipRateKey("2001:db8:1:2:aaaa::1")).toBe("2001:db8:1:2::/64");
    expect(ipRateKey("2001:DB8:1:2:ffff:ffff:ffff:ffff")).toBe("2001:db8:1:2::/64");
    expect(ipRateKey("2001:db8::1")).toBe("2001:db8:0:0::/64");
    expect(ipRateKey("::1")).toBe("0:0:0:0::/64");
  });

  test("IPv4 dentro de IPv6 (::ffff:a.b.c.d) volta a ser IPv4", () => {
    expect(ipRateKey("::ffff:198.51.100.9")).toBe("198.51.100.9");
  });

  test("sem IP, ou valor estranho, vira uma chave só", () => {
    expect(ipRateKey(null)).toBe("unknown");
    expect(ipRateKey("")).toBe("unknown");
    expect(ipRateKey("não é ip")).toBe("unknown");
  });
});
