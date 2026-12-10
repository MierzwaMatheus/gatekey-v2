import { describe, expect, test } from "vitest";
import { api, internal } from "../_generated/api";
import { computeS256Challenge } from "./pkce";
import { createOidcTest, createTenantAndClient, createVerifiedUser } from "../../tests/oidc/setup";

const VERIFIER = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
const SYSTEM_ACTOR = { type: "system" as const };

async function startAuthorize(
  harness: ReturnType<typeof createOidcTest>,
  slug: string,
  clientId: string,
  state = "st1",
) {
  const challenge = await computeS256Challenge(VERIFIER);
  const res = await harness.root.fetch(
    `/t/${slug}/authorize?response_type=code&client_id=${clientId}&redirect_uri=${encodeURIComponent(
      "https://app.mmlo.app/callback",
    )}&code_challenge=${challenge}&code_challenge_method=S256&scope=openid&state=${state}`,
  );
  expect(res.status).toBe(302);
  return new URL(res.headers.get("location")!).searchParams.get("auth_request")!;
}

describe("OIDC access control (resolveAccess integration)", () => {
  test("blocks user without grant on invite client with error=access_denied and no code", async () => {
    const harness = createOidcTest();
    const { clientId } = await createTenantAndClient(harness, {
      slug: "mmlo",
      name: "Invite Only",
      signupMode: "invite",
      redirectUris: ["https://app.mmlo.app/callback"],
    });
    const user = await createVerifiedUser(harness, "uninvited@mmlo.app");
    const requestId = await startAuthorize(harness, "mmlo", clientId, "st-inv");

    const result = await user.asUser.mutation(api.oidc.authorize.completeAuthorization, {
      requestId,
      approveConsent: true,
    });
    expect(result.status).toBe("denied");
    if (result.status !== "denied") throw new Error("expected denied");

    const cb = new URL(result.redirectUrl);
    expect(cb.origin + cb.pathname).toBe("https://app.mmlo.app/callback");
    expect(cb.searchParams.get("error")).toBe("access_denied");
    expect(cb.searchParams.get("state")).toBe("st-inv");
    expect(cb.searchParams.get("code")).toBeNull();
  });

  test("open client with defaultProfile creates grant automatically and issues code", async () => {
    const harness = createOidcTest();
    const { clientDocId, clientId } = await createTenantAndClient(harness, {
      slug: "mmlo",
      name: "Open Auto",
      signupMode: "open",
      defaultProfile: "member",
      redirectUris: ["https://app.mmlo.app/callback"],
    });
    await harness.root.mutation(internal.accessSchema.set, {
      actor: SYSTEM_ACTOR,
      clientId: clientDocId,
      profiles: [{ key: "member", dimensions: [] }],
      scopes: [],
      modifiers: [],
      dimensions: [],
    });
    const user = await createVerifiedUser(harness, "openauto@mmlo.app");
    const requestId = await startAuthorize(harness, "mmlo", clientId, "st-open");

    const result = await user.asUser.mutation(api.oidc.authorize.completeAuthorization, {
      requestId,
      approveConsent: true,
    });
    expect(result.status).toBe("complete");
    if (result.status !== "complete") throw new Error("expected complete");

    const cb = new URL(result.redirectUrl);
    expect(cb.searchParams.get("code")).toBeTruthy();

    const grants = await harness.root.query(internal.grants.listForUserClient, {
      userId: user.userId,
      clientId: clientDocId,
    });
    expect(grants.map((g) => g.profile)).toEqual(["member"]);
  });

  test("open client without defaultProfile returns pending and redirects SPA to /t/<slug>/acesso-pendente", async () => {
    const harness = createOidcTest();
    const { clientDocId, clientId } = await createTenantAndClient(harness, {
      slug: "mmlo",
      name: "Open Pending",
      signupMode: "open",
      redirectUris: ["https://app.mmlo.app/callback"],
    });
    await harness.root.mutation(internal.accessSchema.set, {
      actor: SYSTEM_ACTOR,
      clientId: clientDocId,
      profiles: [{ key: "member", dimensions: [] }],
      scopes: [],
      modifiers: [],
      dimensions: [],
    });
    const user = await createVerifiedUser(harness, "pending@mmlo.app");
    const requestId = await startAuthorize(harness, "mmlo", clientId, "st-pend");

    const result = await user.asUser.mutation(api.oidc.authorize.completeAuthorization, {
      requestId,
      approveConsent: true,
    });
    expect(result.status).toBe("pending");
    if (result.status !== "pending") throw new Error("expected pending");
    expect(new URL(result.redirectUrl).pathname).toBe("/t/mmlo/acesso-pendente");
  });

  test("revoked user is denied on SSO /authorize and on /token authorization_code exchange", async () => {
    const harness = createOidcTest();
    const { clientDocId, clientId } = await createTenantAndClient(harness, {
      slug: "mmlo",
      name: "Revoke Flow",
      signupMode: "open",
      defaultProfile: "member",
      redirectUris: ["https://app.mmlo.app/callback"],
    });
    await harness.root.mutation(internal.accessSchema.set, {
      actor: SYSTEM_ACTOR,
      clientId: clientDocId,
      profiles: [{ key: "member", dimensions: [] }],
      scopes: [],
      modifiers: [],
      dimensions: [],
    });
    const user = await createVerifiedUser(harness, "revoked@mmlo.app");
    const req1 = await startAuthorize(harness, "mmlo", clientId, "st-1");
    const browserBinding = "access-control-test-browser-binding-1234";
    const ok = await user.asUser.mutation(api.oidc.authorize.completeAuthorization, {
      requestId: req1,
      approveConsent: true,
      browserBinding,
    });
    if (ok.status !== "complete") throw new Error("expected complete");
    const code = new URL(ok.redirectUrl).searchParams.get("code")!;

    const sessionRes = await harness.root.fetch("/t/mmlo/session", {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Origin: "https://auth.mmlo.app",
        "Sec-Fetch-Site": "same-origin",
        Cookie: `__Host-gk_handoff=${encodeURIComponent(browserBinding)}`,
      },
      body: new URLSearchParams({ handoffCode: ok.handoffCode }).toString(),
    });
    const ssoCookie = (sessionRes.headers.get("set-cookie") ?? "").split(";")[0]!;

    // Revoke the user's grant before exchanging the code
    const grants = await harness.root.query(internal.grants.listForUserClient, {
      userId: user.userId,
      clientId: clientDocId,
    });
    await harness.root.mutation(internal.grants.revoke, {
      actor: SYSTEM_ACTOR,
      grantId: grants[0]!._id,
    });

    // /token authorization_code must revalidate access and reject with invalid_grant
    const tokenRes = await harness.root.fetch("/t/mmlo/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        client_id: clientId,
        redirect_uri: "https://app.mmlo.app/callback",
        code,
        code_verifier: VERIFIER,
      }).toString(),
    });
    expect(tokenRes.status).toBe(400);
    expect((await tokenRes.json()).error).toBe("invalid_grant");

    // Direct SSO /authorize must also deny: tela /erro do GateKey, com o botão de volta ao app
    const challenge = await computeS256Challenge(VERIFIER);
    const ssoRes = await harness.root.fetch(
      `/t/mmlo/authorize?response_type=code&client_id=${clientId}&redirect_uri=${encodeURIComponent(
        "https://app.mmlo.app/callback",
      )}&code_challenge=${challenge}&code_challenge_method=S256&scope=openid&state=st-rev`,
      { headers: { Cookie: ssoCookie } },
    );
    expect(ssoRes.status).toBe(302);
    const loc = new URL(ssoRes.headers.get("location")!);
    expect(loc.pathname).toBe("/erro");
    expect(loc.searchParams.get("code")).toBeNull();
    const denied = await harness.root.query(api.oidc.authorize.getDeniedAuthRequest, {
      requestId: loc.searchParams.get("auth_request")!,
    });
    const back = new URL(denied!.returnUrl);
    expect(back.searchParams.get("error")).toBe("access_denied");
    expect(back.searchParams.get("state")).toBe("st-rev");
    expect(back.searchParams.get("code")).toBeNull();
  });
});
