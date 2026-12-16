import { describe, expect, test } from "vitest";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { computeS256Challenge } from "./pkce";
import { hashOpaqueToken } from "./tokens";
import { createOidcTest, createTenantAndClient, createVerifiedUser } from "../../tests/oidc/setup";

const VERIFIER = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
const REDIRECT = "https://app.mmlo.app/callback";

/** Usuário com sessão marcada como aberta pelo Google (#28). */
async function googleUser(harness: ReturnType<typeof createOidcTest>) {
  const user = await createVerifiedUser(harness);
  await harness.root.run(async (ctx) => {
    const state = await ctx.db
      .query("authSessionStates")
      .withIndex("by_sessionId", (q) => q.eq("sessionId", user.sessionId))
      .unique();
    await ctx.db.patch("authSessionStates", state!._id, { authMethod: "google" });
  });
  return user;
}

async function startRequest(harness: ReturnType<typeof createOidcTest>, clientId: string) {
  const challenge = await computeS256Challenge(VERIFIER);
  const res = await harness.root.fetch(
    `/t/mmlo/authorize?response_type=code&client_id=${clientId}&redirect_uri=${encodeURIComponent(
      REDIRECT,
    )}&code_challenge=${challenge}&code_challenge_method=S256&scope=openid&state=s1`,
  );
  return new URL(res.headers.get("location")!).searchParams.get("auth_request")!;
}

async function setAllowGoogle(
  harness: ReturnType<typeof createOidcTest>,
  clientDocId: Id<"clients">,
  allow: boolean,
) {
  await harness.root.run((ctx) =>
    ctx.db.patch("clients", clientDocId, { allowGoogleLogin: allow }),
  );
}

describe("authorize com sessão aberta pelo Google (#28)", () => {
  test("app sem Google: tela pede novo login e a conclusão é recusada", async () => {
    const harness = createOidcTest();
    const { clientId } = await createTenantAndClient(harness, { redirectUris: [REDIRECT] });
    const user = await googleUser(harness);
    const requestId = await startRequest(harness, clientId);

    const req = await user.asUser.query(api.oidc.authorize.getAuthRequest, { requestId });
    expect(req?.googleEnabled).toBe(false);
    expect(req?.requiresReauth).toBe(true);

    await expect(
      user.asUser.mutation(api.oidc.authorize.completeAuthorization, {
        requestId,
        approveConsent: true,
      }),
    ).rejects.toThrow(/GOOGLE_LOGIN_NOT_ALLOWED/);
  });

  test("app com Google: a sessão do Google serve", async () => {
    const harness = createOidcTest();
    const { clientId, clientDocId } = await createTenantAndClient(harness, {
      redirectUris: [REDIRECT],
    });
    await setAllowGoogle(harness, clientDocId, true);
    const user = await googleUser(harness);
    const requestId = await startRequest(harness, clientId);

    const req = await user.asUser.query(api.oidc.authorize.getAuthRequest, { requestId });
    expect(req?.googleEnabled).toBe(true);
    expect(req?.requiresReauth).toBe(false);

    const done = await user.asUser.mutation(api.oidc.authorize.completeAuthorization, {
      requestId,
      approveConsent: true,
    });
    expect(done.status).toBe("complete");
  });

  test("SSO por cookie não reaproveita sessão do Google em app sem Google", async () => {
    const harness = createOidcTest();
    const { clientDocId, tenantId } = await createTenantAndClient(harness, {
      redirectUris: [REDIRECT],
    });
    const user = await googleUser(harness);
    const tokenHash = await hashOpaqueToken("sso-token");
    await harness.root.run((ctx) =>
      ctx.db.insert("oidcSsoSessions", {
        tokenHash,
        sessionId: user.sessionId,
        userId: user.userId,
        createdAt: Date.now(),
        lastActiveAt: Date.now(),
        idleExpiresAt: Date.now() + 3_600_000,
        absoluteExpiresAt: Date.now() + 3_600_000,
      }),
    );
    const args = { ssoTokenHash: tokenHash, tenantId, clientDocId, requestedScopes: ["openid"] };
    expect(await harness.root.query(internal.oidc.store.validateSsoForAuthorize, args)).toBeNull();
    await setAllowGoogle(harness, clientDocId, true);
    expect(
      await harness.root.query(internal.oidc.store.validateSsoForAuthorize, args),
    ).not.toBeNull();
  });
});
