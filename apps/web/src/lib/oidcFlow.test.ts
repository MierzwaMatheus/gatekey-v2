import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { formatAuthError } from "./authErrors";
import {
  clearPendingAuthRequest,
  describeScopes,
  readPendingAuthRequest,
  savePendingAuthRequest,
  submitSsoSessionForm,
} from "./oidcFlow";

afterEach(() => {
  sessionStorage.clear();
  vi.restoreAllMocks();
});

describe("authErrors", () => {
  it("traduz códigos conhecidos de erro de autenticação", () => {
    expect(formatAuthError({ error: "INVALID_CREDENTIALS" })).toMatch(/inválidos/i);
    expect(formatAuthError({ error: "RATE_LIMITED", retryAfterMs: 12000 })).toMatch(/12s/);
    expect(formatAuthError({ error: "MISSING_SECRET" })).toMatch(/mesmo navegador/i);
    expect(formatAuthError({ error: "EMAIL_TAKEN" })).toMatch(/já está cadastrado/i);
  });
});

describe("oidcFlow", () => {
  it("traduz escopos OIDC para linguagem simples", () => {
    const items = describeScopes(["openid", "profile", "email", "custom:scope"]);
    expect(items).toHaveLength(4);
    expect(items[0]).toMatchObject({ scope: "openid", title: "Identidade básica" });
    expect(items[1]).toMatchObject({ scope: "profile", title: "Perfil e permissões" });
    expect(items[2]).toMatchObject({ scope: "email", title: "Endereço de e-mail" });
    expect(items[3]).toMatchObject({ scope: "custom:scope", title: "custom:scope" });
  });

  it("salva, lê e limpa auth_request pendente no sessionStorage", () => {
    savePendingAuthRequest("req-123", "tucano");
    expect(readPendingAuthRequest()).toEqual({ requestId: "req-123", tenant: "tucano" });
    clearPendingAuthRequest();
    expect(readPendingAuthRequest()).toBeNull();
  });

  it("submete form POST para /t/<slug>/session com ssoToken e redirectUrl", () => {
    const submitSpy = vi.spyOn(HTMLFormElement.prototype, "submit").mockImplementation(() => {});

    submitSsoSessionForm("mmlo", "sso-tok-1", "https://app.mmlo.app/callback?code=c1");

    expect(submitSpy).toHaveBeenCalledTimes(1);
    const form = submitSpy.mock.instances[0] as HTMLFormElement;
    expect(form.method.toUpperCase()).toBe("POST");
    expect(form.action).toContain("/t/mmlo/session");
    const inputs = Array.from(form.querySelectorAll("input"));
    expect(inputs.find((i) => i.name === "ssoToken")?.value).toBe("sso-tok-1");
    expect(inputs.find((i) => i.name === "redirectUrl")?.value).toBe(
      "https://app.mmlo.app/callback?code=c1",
    );
  });
});
