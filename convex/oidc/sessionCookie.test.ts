import { describe, expect, test } from "vitest";
import { api, internal } from "../_generated/api";
import { computeS256Challenge } from "./pkce";
import { createOidcTest, createTenantAndClient, createVerifiedUser } from "../../tests/oidc/setup";

const VERIFIER = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
const SYSTEM_ACTOR = { type: "system" as const };

describe("OIDC POST /t/<slug>/session & branding", () => {
  test("POST /t/<slug>/session grava cookie gk_sso HttpOnly/Secure/SameSite=Lax/Path=/t/<slug> e redireciona 303", async () => {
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
    });
    if (completed.status !== "complete") throw new Error("expected complete");

    const res = await harness.root.fetch("/t/mmlo/session", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        ssoToken: completed.ssoToken,
        redirectUrl: completed.redirectUrl,
      }).toString(),
    });

    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(completed.redirectUrl);
    const setCookie = res.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain(`gk_sso=${encodeURIComponent(completed.ssoToken)}`);
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("Secure");
    expect(setCookie).toContain("SameSite=Lax");
    expect(setCookie).toContain("Path=/t/mmlo");
  });

  test("POST /t/<slug>/session recusa ssoToken inválido ou ausente com 401", async () => {
    const harness = createOidcTest();
    await createTenantAndClient(harness, {
      slug: "mmlo",
      name: "SPA App",
      redirectUris: ["https://app.mmlo.app/callback"],
    });

    const res = await harness.root.fetch("/t/mmlo/session", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        ssoToken: "token-invalido",
        redirectUrl: "https://app.mmlo.app/callback?code=123",
      }).toString(),
    });

    expect(res.status).toBe(401);
    expect(res.headers.get("set-cookie")).toBeNull();
  });

  test("POST /t/<slug>/session bloqueia open redirect (redirectUrl não autorizado) com 400", async () => {
    const harness = createOidcTest();
    const { clientId } = await createTenantAndClient(harness, {
      slug: "mmlo",
      name: "SPA App",
      redirectUris: ["https://app.mmlo.app/callback"],
    });
    const user = await createVerifiedUser(harness, "openred@mmlo.app");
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
    });
    if (completed.status !== "complete") throw new Error("expected complete");

    const res = await harness.root.fetch("/t/mmlo/session", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        ssoToken: completed.ssoToken,
        redirectUrl: "https://evil.example/steal?code=123",
      }).toString(),
    });

    expect(res.status).toBe(400);
    expect(res.headers.get("set-cookie")).toBeNull();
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
});
