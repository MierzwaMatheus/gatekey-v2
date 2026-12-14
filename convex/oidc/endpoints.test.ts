import { describe, expect, test } from "vitest";
import { api, internal } from "../_generated/api";
import { RATE_LIMITS } from "../lib/rateLimitConfig";
import { computeS256Challenge } from "./pkce";
import { createOidcTest, createTenantAndClient, createVerifiedUser } from "../../tests/oidc/setup";

const VERIFIER = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
const SYSTEM_ACTOR = { type: "system" as const };

async function loginAndGetTokens(
  harness: ReturnType<typeof createOidcTest>,
  opts: {
    slug: string;
    clientId: string;
    redirectUri: string;
    email?: string;
  },
) {
  const user = await createVerifiedUser(harness, opts.email ?? "user@mmlo.app");
  const challenge = await computeS256Challenge(VERIFIER);
  const authRes = await harness.root.fetch(
    `/t/${opts.slug}/authorize?response_type=code&client_id=${opts.clientId}&redirect_uri=${encodeURIComponent(
      opts.redirectUri,
    )}&code_challenge=${challenge}&code_challenge_method=S256&scope=openid%20profile%20email&state=s1`,
  );
  const requestId = new URL(authRes.headers.get("location")!).searchParams.get("auth_request")!;
  const browserBinding = "endpoints-test-browser-binding-123456";
  const completed = await user.asUser.mutation(api.oidc.authorize.completeAuthorization, {
    requestId,
    approveConsent: true,
    browserBinding,
  });
  if (completed.status !== "complete") throw new Error("expected complete");
  const code = new URL(completed.redirectUrl).searchParams.get("code")!;

  const sessionRes = await harness.root.fetch(`/t/${opts.slug}/session`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Origin: "https://auth.mmlo.app",
      "Sec-Fetch-Site": "same-origin",
      Cookie: `__Host-gk_handoff=${encodeURIComponent(browserBinding)}`,
    },
    body: new URLSearchParams({ handoffCode: completed.handoffCode }).toString(),
  });
  const ssoCookie = (sessionRes.headers.get("set-cookie") ?? "").split(";")[0]!;
  const ssoToken = decodeURIComponent(ssoCookie.slice("gk_sso=".length));

  const tokenRes = await harness.root.fetch(`/t/${opts.slug}/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      client_id: opts.clientId,
      redirect_uri: opts.redirectUri,
      code,
      code_verifier: VERIFIER,
    }).toString(),
  });
  const tokens = await tokenRes.json();
  return { user, tokens, ssoToken };
}

describe("OIDC /userinfo, /revoke, /logout and /token rate limit", () => {
  test("GET /t/<slug>/userinfo returns user claims for valid Bearer token and rejects cross-tenant token", async () => {
    const harness = createOidcTest();
    const { clientId: clientA } = await createTenantAndClient(harness, {
      slug: "mmlo",
      name: "SPA A",
      redirectUris: ["https://app.mmlo.app/callback"],
    });
    await createTenantAndClient(harness, {
      slug: "other",
      name: "SPA B",
      redirectUris: ["https://other.mmlo.app/callback"],
    });

    const { user, tokens } = await loginAndGetTokens(harness, {
      slug: "mmlo",
      clientId: clientA,
      redirectUri: "https://app.mmlo.app/callback",
      email: "ui@mmlo.app",
    });

    await harness.root.mutation(internal.userProfiles.setMetadata, {
      actor: SYSTEM_ACTOR,
      userId: user.userId,
      metadata: { name: "Alice UI" },
    });

    const okRes = await harness.root.fetch("/t/mmlo/userinfo", {
      headers: { Authorization: `Bearer ${tokens.access_token}` },
    });
    expect(okRes.status).toBe(200);
    const body = await okRes.json();
    expect(body).toMatchObject({
      sub: user.userId,
      email: "ui@mmlo.app",
      email_verified: true,
      name: "Alice UI",
    });
    expect(body).not.toHaveProperty("profile");

    // Cross-tenant token must be rejected
    const crossTenant = await harness.root.fetch("/t/other/userinfo", {
      headers: { Authorization: `Bearer ${tokens.access_token}` },
    });
    expect(crossTenant.status).toBe(401);

    // Missing token -> 401
    const unauth = await harness.root.fetch("/t/mmlo/userinfo");
    expect(unauth.status).toBe(401);
  });

  test("POST /t/<slug>/revoke revokes refresh token family and records audit log", async () => {
    const harness = createOidcTest();
    const { tenantId, clientId } = await createTenantAndClient(harness, {
      slug: "mmlo",
      name: "SPA Rev",
      redirectUris: ["https://app.mmlo.app/callback"],
    });
    const { tokens } = await loginAndGetTokens(harness, {
      slug: "mmlo",
      clientId,
      redirectUri: "https://app.mmlo.app/callback",
      email: "rev@mmlo.app",
    });

    const revRes = await harness.root.fetch("/t/mmlo/revoke", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        token: tokens.refresh_token,
        client_id: clientId,
      }).toString(),
    });
    expect(revRes.status).toBe(200);

    // Refresh token must no longer work
    const afterRevoke = await harness.root.fetch("/t/mmlo/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        client_id: clientId,
        refresh_token: tokens.refresh_token,
      }).toString(),
    });
    expect(afterRevoke.status).toBe(400);

    // Unknown token still returns 200 per RFC 7009
    const unknownRes = await harness.root.fetch("/t/mmlo/revoke", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        token: "non-existent-token",
        client_id: clientId,
      }).toString(),
    });
    expect(unknownRes.status).toBe(200);

    const logs = await harness.root.query(internal.audit.listByTenant, { tenantId });
    expect(logs.some((l) => l.action === "oidc.token_revoked")).toBe(true);
  });

  test("GET /t/<slug>/logout validates post_logout_redirect_uri, clears SSO, revokes refresh tokens", async () => {
    const harness = createOidcTest();
    const { tenantId, clientId } = await createTenantAndClient(harness, {
      slug: "mmlo",
      name: "SPA Out",
      redirectUris: ["https://app.mmlo.app/callback"],
      postLogoutRedirectUris: ["https://app.mmlo.app/goodbye"],
    });
    const { tokens, ssoToken } = await loginAndGetTokens(harness, {
      slug: "mmlo",
      clientId,
      redirectUri: "https://app.mmlo.app/callback",
      email: "out@mmlo.app",
    });

    // Unlisted post_logout_redirect_uri -> 400 without redirect
    const badLogout = await harness.root.fetch(
      `/t/mmlo/logout?client_id=${clientId}&post_logout_redirect_uri=${encodeURIComponent(
        "https://evil.example/phish",
      )}`,
    );
    expect(badLogout.status).toBe(400);
    expect(badLogout.headers.get("location")).toBeNull();

    // Valid logout clears cookie, revokes refresh tokens, and redirects with state
    const okLogout = await harness.root.fetch(
      `/t/mmlo/logout?client_id=${clientId}&post_logout_redirect_uri=${encodeURIComponent(
        "https://app.mmlo.app/goodbye",
      )}&state=bye1`,
      { headers: { Cookie: `gk_sso=${ssoToken}` } },
    );
    expect(okLogout.status).toBe(302);
    expect(okLogout.headers.get("location")).toBe("https://app.mmlo.app/goodbye?state=bye1");
    expect(okLogout.headers.get("set-cookie")).toContain("gk_sso=");
    expect(okLogout.headers.get("set-cookie")).toContain("Max-Age=0");

    // Refresh token from that session is now revoked
    const afterLogout = await harness.root.fetch("/t/mmlo/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        client_id: clientId,
        refresh_token: tokens.refresh_token,
      }).toString(),
    });
    expect(afterLogout.status).toBe(400);

    const logs = await harness.root.query(internal.audit.listByTenant, { tenantId });
    expect(logs.some((l) => l.action === "oidc.logout")).toBe(true);
  });

  test("enforces T8 rate limit on POST /t/<slug>/token and returns 429 with Retry-After", async () => {
    const harness = createOidcTest();
    const { tenantId, clientId } = await createTenantAndClient(harness, {
      slug: "mmlo",
      name: "Rate Client",
      redirectUris: ["https://app.mmlo.app/callback"],
    });

    // Pre-fill rate limit bucket up to token.ip limit (120) so the next request triggers 429
    const ip = "198.51.100.42";
    await harness.root.run(async (ctx) => {
      await ctx.db.insert("rateLimits", {
        name: "token.ip",
        key: ip,
        windowStart: Date.now(),
        count: RATE_LIMITS["token.ip"].limit,
        blockLogged: false,
      });
    });

    const res = await harness.root.withRequestMetadata({ ip }).fetch("/t/mmlo/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        client_id: clientId,
        refresh_token: "dummy",
      }).toString(),
    });
    expect(res.status).toBe(429);
    expect(Number(res.headers.get("retry-after"))).toBeGreaterThan(0);

    const logs = await harness.root.query(internal.audit.listByTenant, { tenantId });
    expect(logs.some((l) => l.action === "rate_limit.blocked")).toBe(true);
  });

  test("o IP do rate limit vem do Convex: cabeçalho X-Forwarded-For forjado não muda a chave", async () => {
    const harness = createOidcTest();
    const { clientId } = await createTenantAndClient(harness, {
      slug: "mmlo",
      name: "RL App",
      redirectUris: ["https://app.mmlo.app/callback"],
    });
    const realIp = "198.51.100.99";
    await harness.root.run(async (ctx) => {
      await ctx.db.insert("rateLimits", {
        name: "token.ip",
        key: realIp,
        windowStart: Date.now(),
        count: RATE_LIMITS["token.ip"].limit,
        blockLogged: false,
      });
    });

    const res = await harness.root.withRequestMetadata({ ip: realIp }).fetch("/t/mmlo/token", {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        "X-Forwarded-For": "203.0.113.1",
        "X-Real-IP": "203.0.113.2",
      },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        client_id: clientId,
        refresh_token: "dummy",
      }).toString(),
    });
    expect(res.status).toBe(429);
  });

  test("IPv6: endereços diferentes da mesma rede /64 dividem o mesmo limite", async () => {
    const harness = createOidcTest();
    const { clientId } = await createTenantAndClient(harness, {
      slug: "mmlo",
      name: "RL6 App",
      redirectUris: ["https://app.mmlo.app/callback"],
    });
    await harness.root.run(async (ctx) => {
      await ctx.db.insert("rateLimits", {
        name: "token.ip",
        key: "2001:db8:1:2::/64",
        windowStart: Date.now(),
        count: RATE_LIMITS["token.ip"].limit,
        blockLogged: false,
      });
    });
    const res = await harness.root
      .withRequestMetadata({ ip: "2001:db8:1:2:dead:beef:0:7" })
      .fetch("/t/mmlo/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "refresh_token",
          client_id: clientId,
          refresh_token: "dummy",
        }).toString(),
      });
    expect(res.status).toBe(429);
  });

  test("enforces per-client webOrigins ('+' and exact) on CORS headers and OPTIONS preflight", async () => {
    const harness = createOidcTest();
    const { clientId } = await createTenantAndClient(harness, {
      slug: "mmlo",
      name: "CORS App",
      redirectUris: ["https://app.mmlo.app/callback"],
      webOrigins: ["+", "https://extra.mmlo.app"],
    });
    const { tokens } = await loginAndGetTokens(harness, {
      slug: "mmlo",
      clientId,
      redirectUri: "https://app.mmlo.app/callback",
      email: "cors@mmlo.app",
    });

    // Preflight OPTIONS for derived origin ("+") -> allowed
    const preflightAllowed = await harness.root.fetch("/t/mmlo/token", {
      method: "OPTIONS",
      headers: {
        Origin: "https://app.mmlo.app",
        "Access-Control-Request-Method": "POST",
      },
    });
    expect(preflightAllowed.status).toBe(204);
    expect(preflightAllowed.headers.get("access-control-allow-origin")).toBe(
      "https://app.mmlo.app",
    );

    // Preflight OPTIONS for disallowed origin -> no Access-Control-Allow-Origin
    const preflightDenied = await harness.root.fetch("/t/mmlo/token", {
      method: "OPTIONS",
      headers: {
        Origin: "https://evil.example",
        "Access-Control-Request-Method": "POST",
      },
    });
    expect(preflightDenied.status).toBe(204);
    expect(preflightDenied.headers.get("access-control-allow-origin")).toBeNull();

    // Actual /userinfo with explicit webOrigin -> allowed
    const uiAllowed = await harness.root.fetch("/t/mmlo/userinfo", {
      headers: {
        Authorization: `Bearer ${tokens.access_token}`,
        Origin: "https://extra.mmlo.app",
      },
    });
    expect(uiAllowed.status).toBe(200);
    expect(uiAllowed.headers.get("access-control-allow-origin")).toBe("https://extra.mmlo.app");

    // Actual /userinfo with disallowed origin -> no Access-Control-Allow-Origin
    const uiDenied = await harness.root.fetch("/t/mmlo/userinfo", {
      headers: {
        Authorization: `Bearer ${tokens.access_token}`,
        Origin: "https://evil.example",
      },
    });
    expect(uiDenied.status).toBe(200);
    expect(uiDenied.headers.get("access-control-allow-origin")).toBeNull();

    // Actual /revoke with disallowed origin -> no Access-Control-Allow-Origin
    const revDenied = await harness.root.fetch("/t/mmlo/revoke", {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Origin: "https://evil.example",
      },
      body: new URLSearchParams({ token: tokens.refresh_token, client_id: clientId }).toString(),
    });
    expect(revDenied.status).toBe(200);
    expect(revDenied.headers.get("access-control-allow-origin")).toBeNull();
  });
});
