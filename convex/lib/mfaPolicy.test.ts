import { describe, expect, test } from "vitest";
import { effectiveMfaPolicy, initialMfaStatus } from "./mfaPolicy";

describe("política efetiva de MFA do usuário", () => {
  test("sem tenant nenhum vale opcional", () => {
    expect(effectiveMfaPolicy({ tenantPolicies: [], isSuperAdmin: false, forced: false })).toBe(
      "optional",
    );
  });

  test("vale a mais restrita entre os tenants (MFA é por login na central, não por app)", () => {
    expect(
      effectiveMfaPolicy({ tenantPolicies: ["off"], isSuperAdmin: false, forced: false }),
    ).toBe("off");
    expect(
      effectiveMfaPolicy({
        tenantPolicies: ["off", "optional"],
        isSuperAdmin: false,
        forced: false,
      }),
    ).toBe("optional");
    expect(
      effectiveMfaPolicy({
        tenantPolicies: ["optional", "required", "off"],
        isSuperAdmin: false,
        forced: false,
      }),
    ).toBe("required");
  });

  test("super admin é sempre obrigatório, mesmo com tenant desligado", () => {
    expect(effectiveMfaPolicy({ tenantPolicies: ["off"], isSuperAdmin: true, forced: false })).toBe(
      "required",
    );
    expect(effectiveMfaPolicy({ tenantPolicies: [], isSuperAdmin: true, forced: false })).toBe(
      "required",
    );
  });

  test("a exigência marcada no usuário também obriga", () => {
    expect(effectiveMfaPolicy({ tenantPolicies: ["off"], isSuperAdmin: false, forced: true })).toBe(
      "required",
    );
  });
});

describe("estado inicial de MFA da sessão", () => {
  test("passkey dispensa MFA em qualquer política", () => {
    for (const policy of ["off", "optional", "required"] as const) {
      for (const hasTotp of [false, true]) {
        expect(initialMfaStatus({ authMethod: "emailPasskey", policy, hasTotp })).toBe(
          "not_required",
        );
      }
    }
  });

  test("senha com política desligada: sem TOTP não pede MFA, com TOTP confirmado pede sempre", () => {
    expect(initialMfaStatus({ authMethod: "emailPassword", policy: "off", hasTotp: false })).toBe(
      "not_required",
    );
    expect(initialMfaStatus({ authMethod: "emailPassword", policy: "off", hasTotp: true })).toBe(
      "pending",
    );
  });

  test("senha com política opcional pede MFA só para quem cadastrou TOTP", () => {
    expect(
      initialMfaStatus({ authMethod: "emailPassword", policy: "optional", hasTotp: false }),
    ).toBe("not_required");
    expect(
      initialMfaStatus({ authMethod: "emailPassword", policy: "optional", hasTotp: true }),
    ).toBe("pending");
  });

  test("senha com política obrigatória: desafio, ou cadastro se ainda não tem TOTP", () => {
    expect(
      initialMfaStatus({ authMethod: "emailPassword", policy: "required", hasTotp: true }),
    ).toBe("pending");
    expect(
      initialMfaStatus({ authMethod: "emailPassword", policy: "required", hasTotp: false }),
    ).toBe("enroll_required");
  });
});
