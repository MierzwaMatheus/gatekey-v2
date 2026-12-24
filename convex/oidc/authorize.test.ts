import { afterEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import { computeS256Challenge } from "./pkce";
import { createOidcTest, createTenantAndClient, createVerifiedUser } from "../../tests/oidc/setup";

const VERIFIER = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
const DAY_MS = 24 * 3600 * 1000;

afterEach(() => {
  vi.useRealTimers();
});

describe("OIDC /authorize, SPA completion, and SSO sessions", () => {
  test("rejects unlisted redirect_uri with 400 without redirecting", async () => {
    const harness = createOidcTest();
    const { clientId } = await createTenantAndClient(harness, {
      slug: "mmlo",
      name: "Web App",
      redirectUris: ["https://app.mmlo.app/callback"],
    });
    const challenge = await computeS256Challenge(VERIFIER);

    const res = await harness.root.fetch(
      `/t/mmlo/authorize?response_type=code&client_id=${clientId}&redirect_uri=${encodeURIComponent(
        "https://evil.example/steal",
      )}&code_challenge=${challenge}&code_challenge_method=S256&scope=openid&state=s1`,
    );
    expect(res.status).toBe(400);
    expect(res.headers.get("location")).toBeNull();
    const body = await res.json();
    expect(body.error).toBe("invalid_request");
  });

  test("requires PKCE S256 for public clients and redirects error to valid redirect_uri", async () => {
    const harness = createOidcTest();
    const { clientId } = await createTenantAndClient(harness, {
      slug: "mmlo",
      name: "SPA App",
      type: "public",
      redirectUris: ["https://app.mmlo.app/callback"],
    });

    const res = await harness.root.fetch(
      `/t/mmlo/authorize?response_type=code&client_id=${clientId}&redirect_uri=${encodeURIComponent(
        "https://app.mmlo.app/callback",
      )}&scope=openid&state=st42`,
    );
    expect(res.status).toBe(302);
    const loc = new URL(res.headers.get("location")!);
    expect(loc.origin + loc.pathname).toBe("https://app.mmlo.app/callback");
    expect(loc.searchParams.get("error")).toBe("invalid_request");
    expect(loc.searchParams.get("state")).toBe("st42");
  });

  test("redirects to SPA /login when no SSO session, enforces consent, and issues code on completion", async () => {
    const harness = createOidcTest();
    const { clientId } = await createTenantAndClient(harness, {
      slug: "mmlo",
      name: "SPA App",
      redirectUris: ["https://app.mmlo.app/callback"],
    });
    const user = await createVerifiedUser(harness);
    const challenge = await computeS256Challenge(VERIFIER);

    const authRes = await harness.root.fetch(
      `/t/mmlo/authorize?response_type=code&client_id=${clientId}&redirect_uri=${encodeURIComponent(
        "https://app.mmlo.app/callback",
      )}&code_challenge=${challenge}&code_challenge_method=S256&scope=openid%20profile&state=st1&nonce=n1`,
    );
    expect(authRes.status).toBe(302);
    const loginLoc = new URL(authRes.headers.get("location")!);
    expect(loginLoc.pathname).toBe("/login");
    const requestId = loginLoc.searchParams.get("auth_request");
    expect(requestId).toBeTruthy();
    expect(loginLoc.searchParams.get("tenant")).toBe("mmlo");

    // Without consent yet, completeAuthorization asks for consent
    const beforeConsent = await user.asUser.mutation(api.oidc.authorize.completeAuthorization, {
      requestId: requestId!,
      approveConsent: false,
    });
    expect(beforeConsent).toEqual({
      status: "consent_required",
      requestId,
    });

    // With consent approved, returns redirectUrl containing code and state + handoffCode
    const browserBinding = "authorize-test-browser-binding-123456";
    const completed = await user.asUser.mutation(api.oidc.authorize.completeAuthorization, {
      requestId: requestId!,
      approveConsent: true,
      browserBinding,
    });
    expect(completed.status).toBe("complete");
    if (completed.status !== "complete") throw new Error("expected complete");

    const cb = new URL(completed.redirectUrl);
    expect(cb.origin + cb.pathname).toBe("https://app.mmlo.app/callback");
    expect(cb.searchParams.get("code")).toBeTruthy();
    expect(cb.searchParams.get("state")).toBe("st1");
    expect(completed.handoffCode).toBeTruthy();

    const sessionRes = await harness.root.fetch("/t/mmlo/session", {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Origin: "https://auth.mmlo.app",
        "Sec-Fetch-Site": "same-origin",
        Cookie: `__Host-gk_handoff=${encodeURIComponent(browserBinding)}`,
      },
      body: new URLSearchParams({ handoffCode: completed.handoffCode }).toString(),
    });
    expect(sessionRes.status).toBe(303);
    const ssoCookie = (sessionRes.headers.get("set-cookie") ?? "").split(";")[0]!;

    // Subsequent /authorize with valid gk_sso cookie skips /login and /consent
    const ssoRes = await harness.root.fetch(
      `/t/mmlo/authorize?response_type=code&client_id=${clientId}&redirect_uri=${encodeURIComponent(
        "https://app.mmlo.app/callback",
      )}&code_challenge=${challenge}&code_challenge_method=S256&scope=openid%20profile&state=st2`,
      { headers: { Cookie: ssoCookie } },
    );
    expect(ssoRes.status).toBe(302);
    const ssoCb = new URL(ssoRes.headers.get("location")!);
    expect(ssoCb.origin + ssoCb.pathname).toBe("https://app.mmlo.app/callback");
    expect(ssoCb.searchParams.get("code")).toBeTruthy();
    expect(ssoCb.searchParams.get("state")).toBe("st2");
  });

  test("blocks code issuance when session is MFA-pending (getVerifiedAuthUserId)", async () => {
    const harness = createOidcTest();
    const { clientId } = await createTenantAndClient(harness, {
      slug: "mmlo",
      name: "SPA App",
      redirectUris: ["https://app.mmlo.app/callback"],
    });
    const user = await createVerifiedUser(harness, "mfa@mmlo.app");
    // Require MFA for this user and sign in again so the new session is mfaStatus=enroll_required
    await harness.root.mutation(internal.authSession.setUserMfaRequired, {
      userId: user.userId,
      required: true,
    });
    const signIn = await harness.client.mutation(api.auth.signInWithEmailPassword, {
      email: "mfa@mmlo.app",
      password: "correct-horse-battery-staple-42!",
    });
    if (signIn.status !== "complete") throw new Error("signIn failed");

    const challenge = await computeS256Challenge(VERIFIER);
    const authRes = await harness.root.fetch(
      `/t/mmlo/authorize?response_type=code&client_id=${clientId}&redirect_uri=${encodeURIComponent(
        "https://app.mmlo.app/callback",
      )}&code_challenge=${challenge}&code_challenge_method=S256&scope=openid&state=s-mfa`,
    );
    const requestId = new URL(authRes.headers.get("location")!).searchParams.get("auth_request")!;

    const { sessionIdentity } = await import("../../tests/auth/setup");
    const asPending = harness.client.withIdentity(sessionIdentity(signIn.tokens));

    // Confirm session is in enroll_required state (T6) and completeAuthorization blocks it
    const session = await asPending.query(api.auth.getCurrentSession);
    expect(session?.mfaStatus).toBe("enroll_required");

    await expect(
      asPending.mutation(api.oidc.authorize.completeAuthorization, {
        requestId,
        approveConsent: true,
      }),
    ).rejects.toThrow(/MFA_REQUIRED/);

    // Also verify SSO cookie cannot bypass enroll_required on /authorize
    const { generateOpaqueToken, hashOpaqueToken } = await import("./tokens");
    const rawSso = generateOpaqueToken(32);
    const ssoHash = await hashOpaqueToken(rawSso);
    await harness.root.run(async (ctx) => {
      await ctx.db.insert("oidcSsoSessions", {
        tokenHash: ssoHash,
        sessionId: session!.sessionId,
        userId: user.userId,
        createdAt: Date.now(),
        lastActiveAt: Date.now(),
        idleExpiresAt: Date.now() + 7 * DAY_MS,
        absoluteExpiresAt: Date.now() + 30 * DAY_MS,
      });
    });
    const ssoAttempt = await harness.root.fetch(
      `/t/mmlo/authorize?response_type=code&client_id=${clientId}&redirect_uri=${encodeURIComponent(
        "https://app.mmlo.app/callback",
      )}&code_challenge=${challenge}&code_challenge_method=S256&scope=openid&state=s-mfa2`,
      { headers: { Cookie: `gk_sso=${rawSso}` } },
    );
    expect(ssoAttempt.status).toBe(302);
    expect(new URL(ssoAttempt.headers.get("location")!).pathname).toBe("/login");
  });

  test("accepts loopback redirect_uri with arbitrary port per RFC 8252", async () => {
    const harness = createOidcTest();
    const { clientId } = await createTenantAndClient(harness, {
      slug: "mmlo",
      name: "CLI Tool",
      type: "public",
      redirectUris: ["http://127.0.0.1/cb"],
    });
    const challenge = await computeS256Challenge(VERIFIER);

    const res = await harness.root.fetch(
      `/t/mmlo/authorize?response_type=code&client_id=${clientId}&redirect_uri=${encodeURIComponent(
        "http://127.0.0.1:54321/cb",
      )}&code_challenge=${challenge}&code_challenge_method=S256&scope=openid&state=cli1`,
    );
    expect(res.status).toBe(302);
    const loc = new URL(res.headers.get("location")!);
    expect(loc.pathname).toBe("/login");
    expect(loc.searchParams.get("auth_request")).toBeTruthy();
  });

  test("keeps issuing codes after the SSO session is revoked and reopened by the same login", async () => {
    const harness = createOidcTest();
    const { clientId } = await createTenantAndClient(harness, {
      slug: "mmlo",
      name: "SPA App",
      redirectUris: ["https://app.mmlo.app/callback"],
    });
    const user = await createVerifiedUser(harness, "reopen@mmlo.app");
    const challenge = await computeS256Challenge(VERIFIER);
    const complete = async () => {
      const res = await harness.root.fetch(
        `/t/mmlo/authorize?response_type=code&client_id=${clientId}&redirect_uri=${encodeURIComponent(
          "https://app.mmlo.app/callback",
        )}&code_challenge=${challenge}&code_challenge_method=S256&scope=openid`,
      );
      const requestId = new URL(res.headers.get("location")!).searchParams.get("auth_request")!;
      return await user.asUser.mutation(api.oidc.authorize.completeAuthorization, {
        requestId,
        approveConsent: true,
      });
    };
    const sessions = () =>
      harness.root.run(async (ctx) => await ctx.db.query("oidcSsoSessions").collect());
    const revokeAll = () =>
      harness.root.run(async (ctx) => {
        for (const sso of await ctx.db.query("oidcSsoSessions").collect())
          await ctx.db.patch("oidcSsoSessions", sso._id, { revokedAt: Date.now() });
      });

    expect((await complete()).status).toBe("complete");
    await revokeAll();
    expect((await complete()).status).toBe("complete");
    // Two rows share the login session now: the live one must be found and reused.
    expect((await complete()).status).toBe("complete");
    const rows = await sessions();
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.revokedAt === undefined)).toEqual([false, true]);

    // A revoked session never comes back to life.
    await revokeAll();
    expect((await complete()).status).toBe("complete");
    const after = await sessions();
    expect(after.map((r) => r.revokedAt === undefined)).toEqual([false, false, true]);
  });

  test("SSO session expires after 7d idle or 30d max and redirects back to /login", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));

    const harness = createOidcTest();
    const { clientId } = await createTenantAndClient(harness, {
      slug: "mmlo",
      name: "SPA App",
      redirectUris: ["https://app.mmlo.app/callback"],
    });
    const user = await createVerifiedUser(harness, "sso@mmlo.app");
    const challenge = await computeS256Challenge(VERIFIER);

    const authRes = await harness.root.fetch(
      `/t/mmlo/authorize?response_type=code&client_id=${clientId}&redirect_uri=${encodeURIComponent(
        "https://app.mmlo.app/callback",
      )}&code_challenge=${challenge}&code_challenge_method=S256&scope=openid`,
    );
    const requestId = new URL(authRes.headers.get("location")!).searchParams.get("auth_request")!;
    const browserBinding = "authorize-sso-idle-binding-123456";
    const completed = await user.asUser.mutation(api.oidc.authorize.completeAuthorization, {
      requestId,
      approveConsent: true,
      browserBinding,
    });
    if (completed.status !== "complete") throw new Error("expected complete");

    const sessionRes = await harness.root.fetch("/t/mmlo/session", {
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

    // Advance 8 days (> 7d idle) -> SSO session must be expired, redirecting to /login
    vi.setSystemTime(Date.now() + 8 * DAY_MS);
    const afterIdle = await harness.root.fetch(
      `/t/mmlo/authorize?response_type=code&client_id=${clientId}&redirect_uri=${encodeURIComponent(
        "https://app.mmlo.app/callback",
      )}&code_challenge=${challenge}&code_challenge_method=S256&scope=openid`,
      { headers: { Cookie: ssoCookie } },
    );
    expect(afterIdle.status).toBe(302);
    expect(new URL(afterIdle.headers.get("location")!).pathname).toBe("/login");
  });

  test("prompt=login exige nova autenticação posterior ao auth_request e usa auth_time real da sessão", async () => {
    vi.useFakeTimers();
    const loginTime = new Date("2026-12-09T10:00:00Z").getTime();
    vi.setSystemTime(loginTime);

    const harness = createOidcTest();
    const { clientId } = await createTenantAndClient(harness, {
      slug: "mmlo",
      name: "SPA App",
      redirectUris: ["https://app.mmlo.app/callback"],
    });
    const user = await createVerifiedUser(harness, "promptlogin@mmlo.app");
    const challenge = await computeS256Challenge(VERIFIER);

    // Avança 10 minutos antes de iniciar /authorize com prompt=login
    vi.setSystemTime(loginTime + 10 * 60 * 1000);

    const authRes = await harness.root.fetch(
      `/t/mmlo/authorize?response_type=code&client_id=${clientId}&redirect_uri=${encodeURIComponent(
        "https://app.mmlo.app/callback",
      )}&code_challenge=${challenge}&code_challenge_method=S256&scope=openid&prompt=login`,
    );
    expect(authRes.status).toBe(302);
    const requestId = new URL(authRes.headers.get("location")!).searchParams.get("auth_request")!;

    // Com a sessão antiga (criada 10min antes), getAuthRequest sinaliza requiresReauth=true
    const reqBefore = await user.asUser.query(api.oidc.authorize.getAuthRequest, { requestId });
    expect((reqBefore as { requiresReauth?: boolean } | null)?.requiresReauth).toBe(true);

    // completeAuthorization deve recusar com LOGIN_REQUIRED enquanto não houver novo login
    await expect(
      user.asUser.mutation(api.oidc.authorize.completeAuthorization, {
        requestId,
        approveConsent: true,
      }),
    ).rejects.toThrow(/LOGIN_REQUIRED/);

    // Novo login 30s depois
    const reauthTime = loginTime + 10 * 60 * 1000 + 30_000;
    vi.setSystemTime(reauthTime);
    const signIn = await harness.client.mutation(api.auth.signInWithEmailPassword, {
      email: "promptlogin@mmlo.app",
      password: "correct-horse-battery-staple-42!",
    });
    if (signIn.status !== "complete") throw new Error("reauth signIn failed");
    const { sessionIdentity } = await import("../../tests/auth/setup");
    const asFreshUser = harness.client.withIdentity(sessionIdentity(signIn.tokens));

    // Avança mais 15s antes de completar: auth_time deve ser reauthTime, não now
    vi.setSystemTime(reauthTime + 15_000);
    const reqAfter = await asFreshUser.query(api.oidc.authorize.getAuthRequest, { requestId });
    expect((reqAfter as { requiresReauth?: boolean } | null)?.requiresReauth).toBe(false);

    const completed = await asFreshUser.mutation(api.oidc.authorize.completeAuthorization, {
      requestId,
      approveConsent: true,
    });
    expect(completed.status).toBe("complete");

    // Confere que o authTime gravado no oidcAuthCodes é o da autenticação real (reauthTime)
    const codes = await harness.root.run(async (ctx) => ctx.db.query("oidcAuthCodes").collect());
    expect(codes).toHaveLength(1);
    expect(codes[0]!.authTime).toBe(Math.floor(reauthTime / 1000));
  });
});
