import { afterEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import { computeS256Challenge } from "./pkce";
import {
  TEST_SITE_URL,
  createOidcTest,
  createTenantAndClient,
  createVerifiedUser,
} from "../../tests/oidc/setup";

const VERIFIER = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
const SYSTEM_ACTOR = { type: "system" as const };
const GATEKEY_ORIGIN = TEST_SITE_URL;
const BROWSER_BINDING = "browser-nonce-binding-secret-1234567890";

function sameOriginHeaders(binding = BROWSER_BINDING): Record<string, string> {
  return {
    "Content-Type": "application/x-www-form-urlencoded",
    Origin: GATEKEY_ORIGIN,
    "Sec-Fetch-Site": "same-origin",
    Cookie: `__Host-gk_handoff=${encodeURIComponent(binding)}`,
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("OIDC POST /t/<slug>/session & branding", () => {
  test("completeAuthorization devolve handoffCode sem ssoToken, e POST /t/<slug>/session grava gk_sso e redireciona 303", async () => {
    const harness = createOidcTest();
    const { clientId } = await createTenantAndClient(harness, {
      slug: "mmlo",
      name: "SPA App",
      redirectUris: ["https://app.mmlo.app/callback"],
    });
    const user = await createVerifiedUser(harness, "cookie@mmlo.app");
    const challenge = await computeS256Challenge(VERIFIER);

    const authRes = await harness.root.fetch(
      `/t/mmlo/authorize?response_type=code&client_id=${clientId}&redirect_uri=${encodeURIComponent(
        "https://app.mmlo.app/callback",
      )}&code_challenge=${challenge}&code_challenge_method=S256&scope=openid&state=st1`,
    );
    const requestId = new URL(authRes.headers.get("location")!).searchParams.get("auth_request")!;

    const completed = await user.asUser.mutation(api.oidc.authorize.completeAuthorization, {
      requestId,
      approveConsent: true,
      browserBinding: BROWSER_BINDING,
    });
    if (completed.status !== "complete") throw new Error("expected complete");

    expect("ssoToken" in completed).toBe(false);
    expect((completed as { handoffCode?: string }).handoffCode).toBeTruthy();
    const handoffCode = (completed as { handoffCode: string }).handoffCode;

    const res = await harness.root.fetch("/t/mmlo/session", {
      method: "POST",
      headers: sameOriginHeaders(),
      body: new URLSearchParams({
        handoffCode,
        // Mesmo que um atacante envie redirectUrl diferente, o servidor usa o do registro
        redirectUrl: "https://evil.example/steal",
      }).toString(),
    });

    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(completed.redirectUrl);
    const setCookie = res.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain("gk_sso=");
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("Secure");
    expect(setCookie).toContain("SameSite=Lax");
    expect(setCookie).toContain("Path=/t/mmlo");
  });

  test("POST /t/<slug>/session recusa reuso do handoffCode com 401", async () => {
    const harness = createOidcTest();
    const { clientId } = await createTenantAndClient(harness, {
      slug: "mmlo",
      name: "SPA App",
      redirectUris: ["https://app.mmlo.app/callback"],
    });
    const user = await createVerifiedUser(harness, "reuse@mmlo.app");
    const challenge = await computeS256Challenge(VERIFIER);

    const authRes = await harness.root.fetch(
      `/t/mmlo/authorize?response_type=code&client_id=${clientId}&redirect_uri=${encodeURIComponent(
        "https://app.mmlo.app/callback",
      )}&code_challenge=${challenge}&code_challenge_method=S256&scope=openid&state=st1`,
    );
    const requestId = new URL(authRes.headers.get("location")!).searchParams.get("auth_request")!;
    const completed = await user.asUser.mutation(api.oidc.authorize.completeAuthorization, {
      requestId,
      approveConsent: true,
      browserBinding: BROWSER_BINDING,
    });
    if (completed.status !== "complete") throw new Error("expected complete");
    const handoffCode = (completed as { handoffCode: string }).handoffCode;

    const first = await harness.root.fetch("/t/mmlo/session", {
      method: "POST",
      headers: sameOriginHeaders(),
      body: new URLSearchParams({ handoffCode }).toString(),
    });
    expect(first.status).toBe(303);

    const second = await harness.root.fetch("/t/mmlo/session", {
      method: "POST",
      headers: sameOriginHeaders(),
      body: new URLSearchParams({ handoffCode }).toString(),
    });
    expect(second.status).toBe(401);
    expect(second.headers.get("set-cookie")).toBeNull();
  });

  test("POST /t/<slug>/session recusa handoffCode expirado (>60s) com 401", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-09T12:00:00Z"));

    const harness = createOidcTest();
    const { clientId } = await createTenantAndClient(harness, {
      slug: "mmlo",
      name: "SPA App",
      redirectUris: ["https://app.mmlo.app/callback"],
    });
    const user = await createVerifiedUser(harness, "exp@mmlo.app");
    const challenge = await computeS256Challenge(VERIFIER);

    const authRes = await harness.root.fetch(
      `/t/mmlo/authorize?response_type=code&client_id=${clientId}&redirect_uri=${encodeURIComponent(
        "https://app.mmlo.app/callback",
      )}&code_challenge=${challenge}&code_challenge_method=S256&scope=openid&state=st1`,
    );
    const requestId = new URL(authRes.headers.get("location")!).searchParams.get("auth_request")!;
    const completed = await user.asUser.mutation(api.oidc.authorize.completeAuthorization, {
      requestId,
      approveConsent: true,
      browserBinding: BROWSER_BINDING,
    });
    if (completed.status !== "complete") throw new Error("expected complete");
    const handoffCode = (completed as { handoffCode: string }).handoffCode;

    vi.advanceTimersByTime(61_000);

    const res = await harness.root.fetch("/t/mmlo/session", {
      method: "POST",
      headers: sameOriginHeaders(),
      body: new URLSearchParams({ handoffCode }).toString(),
    });
    expect(res.status).toBe(401);
    expect(res.headers.get("set-cookie")).toBeNull();
  });

  test("POST /t/<slug>/session recusa handoffCode de outro tenant com 401", async () => {
    const harness = createOidcTest();
    const { clientId } = await createTenantAndClient(harness, {
      slug: "mmlo",
      name: "SPA App",
      redirectUris: ["https://app.mmlo.app/callback"],
    });
    await createTenantAndClient(harness, {
      slug: "outro",
      name: "Outro App",
      redirectUris: ["https://outro.mmlo.app/callback"],
    });
    const user = await createVerifiedUser(harness, "cross@mmlo.app");
    const challenge = await computeS256Challenge(VERIFIER);

    const authRes = await harness.root.fetch(
      `/t/mmlo/authorize?response_type=code&client_id=${clientId}&redirect_uri=${encodeURIComponent(
        "https://app.mmlo.app/callback",
      )}&code_challenge=${challenge}&code_challenge_method=S256&scope=openid&state=st1`,
    );
    const requestId = new URL(authRes.headers.get("location")!).searchParams.get("auth_request")!;
    const completed = await user.asUser.mutation(api.oidc.authorize.completeAuthorization, {
      requestId,
      approveConsent: true,
      browserBinding: BROWSER_BINDING,
    });
    if (completed.status !== "complete") throw new Error("expected complete");
    const handoffCode = (completed as { handoffCode: string }).handoffCode;

    const wrongTenant = await harness.root.fetch("/t/outro/session", {
      method: "POST",
      headers: sameOriginHeaders(),
      body: new URLSearchParams({ handoffCode }).toString(),
    });
    expect(wrongTenant.status).toBe(401);
    expect(wrongTenant.headers.get("set-cookie")).toBeNull();
  });

  test("POST /t/<slug>/session recusa handoffCode ausente ou desconhecido com 401", async () => {
    const harness = createOidcTest();
    await createTenantAndClient(harness, {
      slug: "mmlo",
      name: "SPA App",
      redirectUris: ["https://app.mmlo.app/callback"],
    });

    const missing = await harness.root.fetch("/t/mmlo/session", {
      method: "POST",
      headers: sameOriginHeaders(),
      body: "",
    });
    expect(missing.status).toBe(401);

    const unknown = await harness.root.fetch("/t/mmlo/session", {
      method: "POST",
      headers: sameOriginHeaders(),
      body: new URLSearchParams({ handoffCode: "inexistente" }).toString(),
    });
    expect(unknown.status).toBe(401);
    expect(unknown.headers.get("set-cookie")).toBeNull();
  });

  test("POST /t/<slug>/session recusa Login CSRF (Origin externo, ausente ou Sec-Fetch-Site cross-site)", async () => {
    const harness = createOidcTest();
    const { clientId } = await createTenantAndClient(harness, {
      slug: "mmlo",
      name: "SPA App",
      redirectUris: ["https://app.mmlo.app/callback"],
    });
    const user = await createVerifiedUser(harness, "csrf@mmlo.app");
    const challenge = await computeS256Challenge(VERIFIER);

    const authRes = await harness.root.fetch(
      `/t/mmlo/authorize?response_type=code&client_id=${clientId}&redirect_uri=${encodeURIComponent(
        "https://app.mmlo.app/callback",
      )}&code_challenge=${challenge}&code_challenge_method=S256&scope=openid&state=st1`,
    );
    const requestId = new URL(authRes.headers.get("location")!).searchParams.get("auth_request")!;
    const completed = await user.asUser.mutation(api.oidc.authorize.completeAuthorization, {
      requestId,
      approveConsent: true,
      browserBinding: BROWSER_BINDING,
    });
    if (completed.status !== "complete") throw new Error("expected complete");
    const handoffCode = completed.handoffCode;

    const evilOrigin = await harness.root.fetch("/t/mmlo/session", {
      method: "POST",
      headers: {
        ...sameOriginHeaders(),
        Origin: "https://evil.example",
        "Sec-Fetch-Site": "cross-site",
      },
      body: new URLSearchParams({ handoffCode }).toString(),
    });
    expect(evilOrigin.status).toBe(403);
    expect(evilOrigin.headers.get("set-cookie")).toBeNull();

    const crossSiteFetch = await harness.root.fetch("/t/mmlo/session", {
      method: "POST",
      headers: {
        ...sameOriginHeaders(),
        "Sec-Fetch-Site": "cross-site",
      },
      body: new URLSearchParams({ handoffCode }).toString(),
    });
    expect(crossSiteFetch.status).toBe(403);
    expect(crossSiteFetch.headers.get("set-cookie")).toBeNull();

    const missingOrigin = await harness.root.fetch("/t/mmlo/session", {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Cookie: `__Host-gk_handoff=${encodeURIComponent(BROWSER_BINDING)}`,
      },
      body: new URLSearchParams({ handoffCode }).toString(),
    });
    expect(missingOrigin.status).toBe(403);
    expect(missingOrigin.headers.get("set-cookie")).toBeNull();
  });

  test("POST /t/<slug>/session recusa handoffCode sem cookie do mesmo navegador ou com vínculo diferente", async () => {
    const harness = createOidcTest();
    const { clientId } = await createTenantAndClient(harness, {
      slug: "mmlo",
      name: "SPA App",
      redirectUris: ["https://app.mmlo.app/callback"],
    });
    const user = await createVerifiedUser(harness, "fixation@mmlo.app");
    const challenge = await computeS256Challenge(VERIFIER);

    const authRes = await harness.root.fetch(
      `/t/mmlo/authorize?response_type=code&client_id=${clientId}&redirect_uri=${encodeURIComponent(
        "https://app.mmlo.app/callback",
      )}&code_challenge=${challenge}&code_challenge_method=S256&scope=openid&state=st1`,
    );
    const requestId = new URL(authRes.headers.get("location")!).searchParams.get("auth_request")!;
    const completed = await user.asUser.mutation(api.oidc.authorize.completeAuthorization, {
      requestId,
      approveConsent: true,
      browserBinding: BROWSER_BINDING,
    });
    if (completed.status !== "complete") throw new Error("expected complete");
    const handoffCode = completed.handoffCode;

    // Vítima não tem o cookie do navegador do atacante
    const withoutCookie = await harness.root.fetch("/t/mmlo/session", {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Origin: GATEKEY_ORIGIN,
        "Sec-Fetch-Site": "same-origin",
      },
      body: new URLSearchParams({ handoffCode }).toString(),
    });
    expect(withoutCookie.status).toBe(401);
    expect(withoutCookie.headers.get("set-cookie")).toBeNull();

    // Vítima tem um cookie diferente de outra sessão
    const wrongCookie = await harness.root.fetch("/t/mmlo/session", {
      method: "POST",
      headers: sameOriginHeaders("outro-navegador-diferente-999999"),
      body: new URLSearchParams({ handoffCode }).toString(),
    });
    expect(wrongCookie.status).toBe(401);
    expect(wrongCookie.headers.get("set-cookie")).toBeNull();
  });

  test("getAuthRequest e getPublicTenantBranding retornam branding do tenant/client", async () => {
    const harness = createOidcTest();
    const { tenantId, clientId } = await createTenantAndClient(harness, {
      slug: "tucano",
      name: "Tucano",
      redirectUris: ["https://tucano.mmlo.app/callback"],
    });
    await harness.root.mutation(internal.tenants.update, {
      actor: SYSTEM_ACTOR,
      tenantId,
      branding: {
        displayName: "Tucano Cloud",
        primaryColor: "#22D3EE",
        logoUrl: "https://tucano.mmlo.app/logo.svg",
      },
    });

    const challenge = await computeS256Challenge(VERIFIER);
    const authRes = await harness.root.fetch(
      `/t/tucano/authorize?response_type=code&client_id=${clientId}&redirect_uri=${encodeURIComponent(
        "https://tucano.mmlo.app/callback",
      )}&code_challenge=${challenge}&code_challenge_method=S256&scope=openid`,
    );
    const requestId = new URL(authRes.headers.get("location")!).searchParams.get("auth_request")!;

    const req = await harness.root.query(api.oidc.authorize.getAuthRequest, { requestId });
    expect(req?.branding).toEqual({
      name: "Tucano Cloud",
      color: "#22D3EE",
      logoSrc: "https://tucano.mmlo.app/logo.svg",
      isCustomBrand: true,
    });

    const pub = await harness.root.query(api.oidc.authorize.getPublicTenantBranding, {
      slug: "tucano",
    });
    expect(pub).toEqual({
      slug: "tucano",
      name: "Tenant tucano",
      branding: {
        name: "Tucano Cloud",
        color: "#22D3EE",
        logoSrc: "https://tucano.mmlo.app/logo.svg",
        isCustomBrand: true,
      },
    });
  });

  test("getAuthRequest retorna loginPage e signupMode do client", async () => {
    const harness = createOidcTest();
    const { clientDocId, clientId } = await createTenantAndClient(harness, {
      slug: "ramirez",
      name: "Ramirez Oficina",
      redirectUris: ["https://ramirez.mmlo.app/callback"],
    });
    await harness.root.mutation(internal.clients.update, {
      actor: SYSTEM_ACTOR,
      clientId: clientDocId,
      signupMode: "invite",
      defaultProfile: null,
      loginPage: {
        layout: "split",
        theme: "light",
        panelBg: "#550910",
        showGateKeyBadge: false,
      },
    });

    const challenge = await computeS256Challenge(VERIFIER);
    const authRes = await harness.root.fetch(
      `/t/ramirez/authorize?response_type=code&client_id=${clientId}&redirect_uri=${encodeURIComponent(
        "https://ramirez.mmlo.app/callback",
      )}&code_challenge=${challenge}&code_challenge_method=S256&scope=openid`,
    );
    const requestId = new URL(authRes.headers.get("location")!).searchParams.get("auth_request")!;

    const req = await harness.root.query(api.oidc.authorize.getAuthRequest, { requestId });
    expect(req?.signupMode).toBe("invite");
    expect(req?.loginPage).toEqual({
      layout: "split",
      theme: "light",
      panelBg: "#550910",
      showGateKeyBadge: false,
    });
  });
});
