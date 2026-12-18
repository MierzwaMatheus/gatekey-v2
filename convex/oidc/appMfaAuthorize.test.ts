import { describe, expect, test } from "vitest";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { computeS256Challenge } from "./pkce";
import { hashOpaqueToken } from "./tokens";
import { createOidcTest, createTenantAndClient, createVerifiedUser } from "../../tests/oidc/setup";

const VERIFIER = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
const REDIRECT = "https://app.mmlo.app/callback";
type Harness = ReturnType<typeof createOidcTest>;

async function startRequest(harness: Harness, clientId: string) {
  const challenge = await computeS256Challenge(VERIFIER);
  const res = await harness.root.fetch(
    `/t/mmlo/authorize?response_type=code&client_id=${clientId}&redirect_uri=${encodeURIComponent(
      REDIRECT,
    )}&code_challenge=${challenge}&code_challenge_method=S256&scope=openid&state=s1`,
  );
  return new URL(res.headers.get("location")!).searchParams.get("auth_request")!;
}

async function setRequireMfa(harness: Harness, clientDocId: Id<"clients">, on: boolean) {
  await harness.root.run((ctx) => ctx.db.patch("clients", clientDocId, { requireMfa: on }));
}

async function patchSession(
  harness: Harness,
  sessionId: string,
  patch: { authMethod?: "emailPassword" | "emailPasskey" | "google"; mfaStatus?: "verified" },
) {
  await harness.root.run(async (ctx) => {
    const state = await ctx.db
      .query("authSessionStates")
      .withIndex("by_sessionId", (q) => q.eq("sessionId", sessionId))
      .unique();
    await ctx.db.patch("authSessionStates", state!._id, patch);
  });
}

async function postToken(harness: Harness, params: Record<string, string>) {
  return await harness.root.fetch(`/t/mmlo/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(params).toString(),
  });
}

describe("MFA obrigatório por app (#30)", () => {
  test("senha sem código: a tela pede MFA e a conclusão é recusada", async () => {
    const harness = createOidcTest();
    const { clientId, clientDocId } = await createTenantAndClient(harness, {
      redirectUris: [REDIRECT],
    });
    await setRequireMfa(harness, clientDocId, true);
    const user = await createVerifiedUser(harness);
    const requestId = await startRequest(harness, clientId);

    const req = await user.asUser.query(api.oidc.authorize.getAuthRequest, { requestId });
    expect(req?.appMfaRequired).toBe(true);

    await expect(
      user.asUser.mutation(api.oidc.authorize.completeAuthorization, {
        requestId,
        approveConsent: true,
      }),
    ).rejects.toThrow(/APP_MFA_REQUIRED/);
  });

  test("chave desligada ou tenant fora do opcional: passa direto", async () => {
    const harness = createOidcTest();
    const { clientId, clientDocId, tenantId } = await createTenantAndClient(harness, {
      redirectUris: [REDIRECT],
    });
    const user = await createVerifiedUser(harness);
    let requestId = await startRequest(harness, clientId);
    let req = await user.asUser.query(api.oidc.authorize.getAuthRequest, { requestId });
    expect(req?.appMfaRequired).toBe(false);

    await setRequireMfa(harness, clientDocId, true);
    await harness.root.run((ctx) => ctx.db.patch("tenants", tenantId, { mfaPolicy: "off" }));
    requestId = await startRequest(harness, clientId);
    req = await user.asUser.query(api.oidc.authorize.getAuthRequest, { requestId });
    expect(req?.appMfaRequired).toBe(false);
    const done = await user.asUser.mutation(api.oidc.authorize.completeAuthorization, {
      requestId,
      approveConsent: true,
    });
    expect(done.status).toBe("complete");
  });

  test.each([
    ["sessão verificada", { mfaStatus: "verified" as const }],
    ["passkey", { authMethod: "emailPasskey" as const }],
    ["Google", { authMethod: "google" as const }],
  ])("%s passa", async (_label, patch) => {
    const harness = createOidcTest();
    const { clientId, clientDocId } = await createTenantAndClient(harness, {
      redirectUris: [REDIRECT],
    });
    await harness.root.run((ctx) =>
      ctx.db.patch("clients", clientDocId, { requireMfa: true, allowGoogleLogin: true }),
    );
    const user = await createVerifiedUser(harness);
    await patchSession(harness, user.sessionId, patch);
    const requestId = await startRequest(harness, clientId);
    const req = await user.asUser.query(api.oidc.authorize.getAuthRequest, { requestId });
    expect(req?.appMfaRequired).toBe(false);
    const done = await user.asUser.mutation(api.oidc.authorize.completeAuthorization, {
      requestId,
      approveConsent: true,
    });
    expect(done.status).toBe("complete");
  });

  test("desistir volta ao app com o erro e não derruba a sessão", async () => {
    const harness = createOidcTest();
    const { clientId, clientDocId } = await createTenantAndClient(harness, {
      redirectUris: [REDIRECT],
    });
    await setRequireMfa(harness, clientDocId, true);
    const user = await createVerifiedUser(harness);
    const requestId = await startRequest(harness, clientId);

    const res = await user.asUser.mutation(api.oidc.authorize.denyForAppMfa, { requestId });
    const url = new URL(res.redirectUrl);
    expect(url.origin + url.pathname).toBe(REDIRECT);
    expect(url.searchParams.get("error")).toBe("access_denied");
    expect(url.searchParams.get("state")).toBe("s1");
    expect(await user.asUser.query(api.auth.getCurrentSession)).not.toBeNull();
  });

  test("SSO por cookie não reaproveita sessão sem código", async () => {
    const harness = createOidcTest();
    const { clientDocId, tenantId } = await createTenantAndClient(harness, {
      redirectUris: [REDIRECT],
    });
    const user = await createVerifiedUser(harness);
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
    await setRequireMfa(harness, clientDocId, true);
    expect(await harness.root.query(internal.oidc.store.validateSsoForAuthorize, args)).toBeNull();
    await patchSession(harness, user.sessionId, { mfaStatus: "verified" });
    expect(
      await harness.root.query(internal.oidc.store.validateSsoForAuthorize, args),
    ).not.toBeNull();
  });

  test("chave ligada depois: a renovação de quem entrou sem código é recusada", async () => {
    const harness = createOidcTest();
    const { clientId, clientDocId } = await createTenantAndClient(harness, {
      redirectUris: [REDIRECT],
    });
    const user = await createVerifiedUser(harness);
    const requestId = await startRequest(harness, clientId);
    const done = await user.asUser.mutation(api.oidc.authorize.completeAuthorization, {
      requestId,
      approveConsent: true,
    });
    if (done.status !== "complete") throw new Error("expected complete");
    const code = new URL(done.redirectUrl).searchParams.get("code")!;
    const tokens = await (
      await postToken(harness, {
        grant_type: "authorization_code",
        client_id: clientId,
        redirect_uri: REDIRECT,
        code,
        code_verifier: VERIFIER,
      })
    ).json();

    await setRequireMfa(harness, clientDocId, true);
    const refused = await postToken(harness, {
      grant_type: "refresh_token",
      client_id: clientId,
      refresh_token: tokens.refresh_token,
    });
    expect(refused.status).toBe(400);
    expect((await refused.json()).error).toBe("invalid_grant");

    // Quem cadastrou o código na sessão volta a renovar normalmente.
    await patchSession(harness, user.sessionId, { mfaStatus: "verified" });
    const ok = await postToken(harness, {
      grant_type: "refresh_token",
      client_id: clientId,
      refresh_token: tokens.refresh_token,
    });
    expect(ok.status).toBe(200);
  });
});
