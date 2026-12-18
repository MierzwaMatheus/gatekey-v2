import { describe, expect, it } from "vitest";
import { appMfaLockReason, isAppMfaActive, meetsAppMfa } from "./appMfa";

const optional = { mfaPolicy: "optional" as const };
const on = { requireMfa: true };

describe("isAppMfaActive", () => {
  it("vale só com a chave ligada e o tenant em opcional", () => {
    expect(isAppMfaActive(on, optional)).toBe(true);
    expect(isAppMfaActive({}, optional)).toBe(false);
    expect(isAppMfaActive({ requireMfa: false }, optional)).toBe(false);
    expect(isAppMfaActive(on, { mfaPolicy: "off" })).toBe(false);
    expect(isAppMfaActive(on, { mfaPolicy: "required" })).toBe(false);
  });
});

describe("meetsAppMfa", () => {
  it("sem a chave ativa, qualquer sessão passa", () => {
    expect(
      meetsAppMfa({}, optional, { authMethod: "emailPassword", mfaStatus: "not_required" }),
    ).toBe(true);
  });
  it("senha sem código é barrada", () => {
    expect(
      meetsAppMfa(on, optional, { authMethod: "emailPassword", mfaStatus: "not_required" }),
    ).toBe(false);
  });
  it("sessão verificada, passkey e Google passam", () => {
    expect(meetsAppMfa(on, optional, { authMethod: "emailPassword", mfaStatus: "verified" })).toBe(
      true,
    );
    expect(
      meetsAppMfa(on, optional, { authMethod: "emailPasskey", mfaStatus: "not_required" }),
    ).toBe(true);
    expect(meetsAppMfa(on, optional, { authMethod: "google", mfaStatus: "not_required" })).toBe(
      true,
    );
  });
  it("sem estado de sessão, trata como senha sem código", () => {
    expect(meetsAppMfa(on, optional, null)).toBe(false);
  });
});

describe("appMfaLockReason", () => {
  it("diz por que a chave fica sem efeito", () => {
    expect(appMfaLockReason(optional)).toBeNull();
    expect(appMfaLockReason({ mfaPolicy: "off" })).toBe("tenant_off");
    expect(appMfaLockReason({ mfaPolicy: "required" })).toBe("tenant_required");
  });
});
