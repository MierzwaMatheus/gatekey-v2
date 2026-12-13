import { createLocalJWKSet, decodeProtectedHeader, jwtVerify } from "jose";
import { afterEach, describe, expect, test, vi } from "vitest";
import { api, components, internal } from "../_generated/api";
import { computeS256Challenge } from "./pkce";
import { createOidcTest, createTenantAndClient, createVerifiedUser } from "../../tests/oidc/setup";

const VERIFIER = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
const SYSTEM_ACTOR = { type: "system" as const };

afterEach(() => {
  vi.useRealTimers();
});

async function issueAuthCode(
  harness: ReturnType<typeof createOidcTest>,
  opts: {
    slug: string;
    clientId: string;
    redirectUri: string;
    asUser: Awaited<ReturnType<typeof createVerifiedUser>>["asUser"];
    verifier?: string;
    nonce?: string;
    scope?: string;
  },
) {
  const challenge = await computeS256Challenge(opts.verifier ?? VERIFIER);
  const authRes = await harness.root.fetch(
    `/t/${opts.slug}/authorize?response_type=code&client_id=${opts.clientId}&redirect_uri=${encodeURIComponent(
      opts.redirectUri,
    )}&code_challenge=${challenge}&code_challenge_method=S256&scope=${encodeURIComponent(
      opts.scope ?? "openid profile email",
    )}&state=st1${opts.nonce ? `&nonce=${encodeURIComponent(opts.nonce)}` : ""}`,
  );
  const requestId = new URL(authRes.headers.get("location")!).searchParams.get("auth_request")!;
  const completed = await opts.asUser.mutation(api.oidc.authorize.completeAuthorization, {
    requestId,
    approveConsent: true,
  });
  if (completed.status !== "complete") throw new Error("expected complete");
  return new URL(completed.redirectUrl).searchParams.get("code")!;
}

async function postToken(
  harness: ReturnType<typeof createOidcTest>,
  slug: string,
  params: Record<string, string>,
  headers: Record<string, string> = {},
) {
  const body = new URLSearchParams(params).toString();
  return await harness.root.fetch(`/t/${slug}/token`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      ...headers,
    },
    body,
  });
}

describe("OIDC /token endpoint", () => {
  test("authorization_code + PKCE issues access_token and id_token verifiable by published JWKS and matching discovery issuer", async () => {
    const harness = createOidcTest();
    const { tenantId, clientDocId, clientId } = await createTenantAndClient(harness, {
      slug: "mmlo",
      name: "MY SHORT Web",
      signupMode: "invite",
      redirectUris: ["https://app.mmlo.app/callback"],
    });
    const user = await createVerifiedUser(harness, "alice@mmlo.app");

    // Seed accessSchema + grant + userProfile so token claims carry real gv, roles, grants, profile
    await harness.root.mutation(internal.accessSchema.set, {
      actor: SYSTEM_ACTOR,
      clientId: clientDocId,
      profiles: [{ key: "admin", dimensions: [] }],
      permissions: [{ key: "links:write" }, { key: "bypass_limit" }],
      dimensions: [],
    });
    await harness.root.mutation(internal.grants.grant, {
      actor: SYSTEM_ACTOR,
      clientId: clientDocId,
      userId: user.userId,
      profile: "admin",
      permissions: ["links:write", "bypass_limit"],
    });
    await harness.root.mutation(internal.userProfiles.setMetadata, {
      actor: SYSTEM_ACTOR,
      userId: user.userId,
      metadata: { displayName: "Alice" },
    });

    const code = await issueAuthCode(harness, {
      slug: "mmlo",
      clientId,
      redirectUri: "https://app.mmlo.app/callback",
      asUser: user.asUser,
      nonce: "nonce-xyz-123",
    });

    const tokenRes = await postToken(harness, "mmlo", {
      grant_type: "authorization_code",
      client_id: clientId,
      redirect_uri: "https://app.mmlo.app/callback",
      code,
      code_verifier: VERIFIER,
    });
    expect(tokenRes.status).toBe(200);
    expect(tokenRes.headers.get("cache-control")).toBe("no-store");
    const tokens = await tokenRes.json();
    expect(tokens.token_type).toBe("Bearer");
    expect(tokens.expires_in).toBe(300);
    expect(tokens.access_token).toBeTruthy();
    expect(tokens.id_token).toBeTruthy();
    expect(tokens.refresh_token).toBeTruthy();

    // Verify issuer == .well-known issuer and signature validates via published JWKS
    const disc = await (
      await harness.root.fetch("/t/mmlo/.well-known/openid-configuration")
    ).json();
    const jwksBody = await (await harness.root.fetch("/t/mmlo/jwks")).json();
    const jwks = createLocalJWKSet(jwksBody);

    const atHeader = decodeProtectedHeader(tokens.access_token);
    expect(atHeader.alg).toBe("RS256");
    expect(atHeader.typ).toBe("at+jwt");

    const { payload: atPayload } = await jwtVerify(tokens.access_token, jwks, {
      issuer: disc.issuer,
      audience: clientId,
    });
    expect(atPayload.iss).toBe(disc.issuer);
    expect(atPayload.aud).toBe(clientId);
    expect(atPayload.sub).toBe(user.userId);
    expect(atPayload.jti).toBeTruthy();
    expect(atPayload.gv).toBe(1);
    expect(atPayload.roles).toEqual(["admin"]);
    expect(atPayload.access).toEqual({
      profiles: ["admin"],
      permissions: ["bypass_limit", "links:write"],
    });
    expect(atPayload.profile).toEqual({ email: "alice@mmlo.app", email_verified: true });
    expect((atPayload.exp as number) - (atPayload.iat as number)).toBe(300);

    // Verify id_token RS256 against published JWKS + nonce
    const { payload: idPayload } = await jwtVerify(tokens.id_token, jwks, {
      issuer: disc.issuer,
      audience: clientId,
    });
    expect(idPayload.sub).toBe(user.userId);
    expect(idPayload.nonce).toBe("nonce-xyz-123");
    expect(idPayload.email).toBe("alice@mmlo.app");
    expect(typeof idPayload.auth_time).toBe("number");

    // Audit log recorded issuance
    const logs = await harness.root.query(internal.audit.listByTenant, { tenantId });
    expect(logs.some((l) => l.action === "oidc.token_issued")).toBe(true);
  });

  test("rejects wrong PKCE code_verifier", async () => {
    const harness = createOidcTest();
    const { clientId } = await createTenantAndClient(harness, {
      slug: "mmlo",
      name: "SPA App",
      redirectUris: ["https://app.mmlo.app/callback"],
    });
    const user = await createVerifiedUser(harness, "pkce@mmlo.app");
    const code = await issueAuthCode(harness, {
      slug: "mmlo",
      clientId,
      redirectUri: "https://app.mmlo.app/callback",
      asUser: user.asUser,
    });

    const res = await postToken(harness, "mmlo", {
      grant_type: "authorization_code",
      client_id: clientId,
      redirect_uri: "https://app.mmlo.app/callback",
      code,
      code_verifier: "wrong-verifier-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("invalid_grant");
  });

  test("rejects reused authorization code and records audit event", async () => {
    const harness = createOidcTest();
    const { tenantId, clientId } = await createTenantAndClient(harness, {
      slug: "mmlo",
      name: "SPA App",
      redirectUris: ["https://app.mmlo.app/callback"],
    });
    const user = await createVerifiedUser(harness, "reuse-code@mmlo.app");
    const code = await issueAuthCode(harness, {
      slug: "mmlo",
      clientId,
      redirectUri: "https://app.mmlo.app/callback",
      asUser: user.asUser,
    });

    const first = await postToken(harness, "mmlo", {
      grant_type: "authorization_code",
      client_id: clientId,
      redirect_uri: "https://app.mmlo.app/callback",
      code,
      code_verifier: VERIFIER,
    });
    expect(first.status).toBe(200);
    const { refresh_token: r1 } = await first.json();

    const second = await postToken(harness, "mmlo", {
      grant_type: "authorization_code",
      client_id: clientId,
      redirect_uri: "https://app.mmlo.app/callback",
      code,
      code_verifier: VERIFIER,
    });
    expect(second.status).toBe(400);
    expect((await second.json()).error).toBe("invalid_grant");

    // Reusing the code also revokes derived refresh tokens
    const refreshAfter = await postToken(harness, "mmlo", {
      grant_type: "refresh_token",
      client_id: clientId,
      refresh_token: r1,
    });
    expect(refreshAfter.status).toBe(400);

    const logs = await harness.root.query(internal.audit.listByTenant, { tenantId });
    expect(logs.some((l) => l.action === "oidc.code_reused")).toBe(true);
  });

  test("rotates refresh_token and revokes entire family on reuse detection", async () => {
    const harness = createOidcTest();
    const { tenantId, clientId } = await createTenantAndClient(harness, {
      slug: "mmlo",
      name: "SPA App",
      redirectUris: ["https://app.mmlo.app/callback"],
    });
    const user = await createVerifiedUser(harness, "refresh@mmlo.app");
    const code = await issueAuthCode(harness, {
      slug: "mmlo",
      clientId,
      redirectUri: "https://app.mmlo.app/callback",
      asUser: user.asUser,
    });

    const initial = await (
      await postToken(harness, "mmlo", {
        grant_type: "authorization_code",
        client_id: clientId,
        redirect_uri: "https://app.mmlo.app/callback",
        code,
        code_verifier: VERIFIER,
      })
    ).json();

    // Rotate R1 -> R2
    const rotatedRes = await postToken(harness, "mmlo", {
      grant_type: "refresh_token",
      client_id: clientId,
      refresh_token: initial.refresh_token,
    });
    expect(rotatedRes.status).toBe(200);
    const rotated = await rotatedRes.json();
    expect(rotated.refresh_token).toBeTruthy();
    expect(rotated.refresh_token).not.toBe(initial.refresh_token);

    // Replay R1 -> triggers reuse detection and revokes the entire family (including R2)
    const replayRes = await postToken(harness, "mmlo", {
      grant_type: "refresh_token",
      client_id: clientId,
      refresh_token: initial.refresh_token,
    });
    expect(replayRes.status).toBe(400);
    expect((await replayRes.json()).error).toBe("invalid_grant");

    // R2 must now also be revoked!
    const r2Res = await postToken(harness, "mmlo", {
      grant_type: "refresh_token",
      client_id: clientId,
      refresh_token: rotated.refresh_token,
    });
    expect(r2Res.status).toBe(400);
    expect((await r2Res.json()).error).toBe("invalid_grant");

    const logs = await harness.root.query(internal.audit.listByTenant, { tenantId });
    expect(logs.some((l) => l.action === "oidc.refresh_reuse_detected")).toBe(true);
  });

  test("blocking a user revokes active refresh tokens immediately", async () => {
    const harness = createOidcTest();
    const { tenantId, clientDocId, clientId } = await createTenantAndClient(harness, {
      slug: "mmlo",
      name: "SPA App",
      redirectUris: ["https://app.mmlo.app/callback"],
    });
    const user = await createVerifiedUser(harness, "blocked@mmlo.app");
    const code = await issueAuthCode(harness, {
      slug: "mmlo",
      clientId,
      redirectUri: "https://app.mmlo.app/callback",
      asUser: user.asUser,
    });
    const { refresh_token } = await (
      await postToken(harness, "mmlo", {
        grant_type: "authorization_code",
        client_id: clientId,
        redirect_uri: "https://app.mmlo.app/callback",
        code,
        code_verifier: VERIFIER,
      })
    ).json();

    await harness.root.mutation(internal.oidc.store.blockUser, {
      userId: user.userId,
      tenantId,
      clientId: clientDocId,
      reason: "compromised",
    });

    const afterBlock = await postToken(harness, "mmlo", {
      grant_type: "refresh_token",
      client_id: clientId,
      refresh_token,
    });
    expect(afterBlock.status).toBe(400);
    expect((await afterBlock.json()).error).toBe("invalid_grant");
  });

  test("client_credentials verifies secret via T1 verifyClientSecret and rejects wrong secret", async () => {
    const harness = createOidcTest();
    const { clientId } = await createTenantAndClient(harness, {
      slug: "mmlo",
      name: "Mgmt Service",
      type: "confidential",
      secret: "correct-secret-xyz",
      redirectUris: ["https://svc.mmlo.app/cb"],
      managementScopes: ["entities:write", "notifications:write"],
    });

    const bad = await postToken(harness, "mmlo", {
      grant_type: "client_credentials",
      client_id: clientId,
      client_secret: "wrong-secret",
      scope: "entities:write",
    });
    expect(bad.status).toBe(401);
    expect((await bad.json()).error).toBe("invalid_client");

    const basic = btoa(`${clientId}:correct-secret-xyz`);
    const ok = await postToken(
      harness,
      "mmlo",
      {
        grant_type: "client_credentials",
        scope: "entities:write notifications:write",
      },
      { Authorization: `Basic ${basic}` },
    );
    expect(ok.status).toBe(200);
    const body = await ok.json();
    expect(body.access_token).toBeTruthy();
    expect(body.refresh_token).toBeUndefined();
    expect(body.id_token).toBeUndefined();

    const jwks = createLocalJWKSet(await (await harness.root.fetch("/t/mmlo/jwks")).json());
    const { payload } = await jwtVerify(body.access_token, jwks, {
      issuer: "https://auth.mmlo.app/t/mmlo",
      audience: clientId,
    });
    expect(payload.sub).toBe(clientId);
    expect(payload.tenant).toBe("mmlo");
    expect(payload.scope).toBe("entities:write notifications:write");
  });

  test("client_credentials só leva no token os escopos de gestão que o client pode", async () => {
    const harness = createOidcTest();
    const { clientId } = await createTenantAndClient(harness, {
      slug: "mmlo",
      type: "confidential",
      secret: "s3cret-s3cret-s3cret",
      redirectUris: ["https://svc.mmlo.app/cb"],
      managementScopes: ["entities:read", "grants:read"],
    });
    const ask = async (scope?: string) => {
      const res = await postToken(harness, "mmlo", {
        grant_type: "client_credentials",
        client_id: clientId,
        client_secret: "s3cret-s3cret-s3cret",
        ...(scope === undefined ? {} : { scope }),
      });
      expect(res.status).toBe(200);
      return (await res.json()).scope as string;
    };
    expect(await ask("entities:read grants:write clients:write openid")).toBe("entities:read");
    expect(await ask()).toBe("entities:read grants:read");
    expect(await ask("invites:write")).toBe("");
  });

  test("enforces configurable per-client refresh idle and max lifetimes", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));

    const harness = createOidcTest();
    const { clientId } = await createTenantAndClient(harness, {
      slug: "mmlo",
      name: "Short Refresh",
      redirectUris: ["https://app.mmlo.app/callback"],
      session: { accessTokenTtlSec: 300, refreshIdleSec: 3600, refreshMaxSec: 7200 },
    });
    const user = await createVerifiedUser(harness, "ttl@mmlo.app");
    const code = await issueAuthCode(harness, {
      slug: "mmlo",
      clientId,
      redirectUri: "https://app.mmlo.app/callback",
      asUser: user.asUser,
    });
    const { refresh_token: r1 } = await (
      await postToken(harness, "mmlo", {
        grant_type: "authorization_code",
        client_id: clientId,
        redirect_uri: "https://app.mmlo.app/callback",
        code,
        code_verifier: VERIFIER,
      })
    ).json();

    // Advance 45 min (< 1h idle) -> rotation succeeds
    vi.setSystemTime(Date.now() + 45 * 60 * 1000);
    const r2Res = await postToken(harness, "mmlo", {
      grant_type: "refresh_token",
      client_id: clientId,
      refresh_token: r1,
    });
    expect(r2Res.status).toBe(200);
    const { refresh_token: r2 } = await r2Res.json();

    // Advance another 80 min (total 125 min > 120 min absolute max) -> fails
    vi.setSystemTime(Date.now() + 80 * 60 * 1000);
    const expiredRes = await postToken(harness, "mmlo", {
      grant_type: "refresh_token",
      client_id: clientId,
      refresh_token: r2,
    });
    expect(expiredRes.status).toBe(400);
    expect((await expiredRes.json()).error).toBe("invalid_grant");
  });

  test("revoking non-last grant keeps refresh alive (updated gv); revoking last grant revokes refresh immediately", async () => {
    const harness = createOidcTest();
    const { tenantId, clientDocId, clientId } = await createTenantAndClient(harness, {
      slug: "mmlo",
      name: "Grants App",
      signupMode: "invite",
      redirectUris: ["https://app.mmlo.app/callback"],
    });
    const user = await createVerifiedUser(harness, "grants@mmlo.app");

    await harness.root.mutation(internal.entities.createType, {
      actor: SYSTEM_ACTOR,
      tenantId,
      key: "loja",
      name: "Loja",
    });
    const lojaA = await harness.root.mutation(internal.entities.create, {
      actor: SYSTEM_ACTOR,
      tenantId,
      type: "loja",
      name: "Loja A",
      externalId: "loja-a",
    });
    const lojaB = await harness.root.mutation(internal.entities.create, {
      actor: SYSTEM_ACTOR,
      tenantId,
      type: "loja",
      name: "Loja B",
      externalId: "loja-b",
    });
    await harness.root.mutation(internal.accessSchema.set, {
      actor: SYSTEM_ACTOR,
      clientId: clientDocId,
      profiles: [{ key: "manager", dimensions: ["loja"] }],
      permissions: [{ key: "orders:read" }],
      dimensions: [{ key: "loja", entityType: "loja" }],
    });
    const g1 = await harness.root.mutation(internal.grants.grant, {
      actor: SYSTEM_ACTOR,
      clientId: clientDocId,
      userId: user.userId,
      profile: "manager",
      permissions: ["orders:read"],
      dimensions: [{ dimension: "loja", entityId: lojaA }],
    });
    const g2 = await harness.root.mutation(internal.grants.grant, {
      actor: SYSTEM_ACTOR,
      clientId: clientDocId,
      userId: user.userId,
      profile: "manager",
      permissions: ["orders:read"],
      dimensions: [{ dimension: "loja", entityId: lojaB }],
    });

    const code = await issueAuthCode(harness, {
      slug: "mmlo",
      clientId,
      redirectUri: "https://app.mmlo.app/callback",
      asUser: user.asUser,
    });
    const { refresh_token: r1 } = await (
      await postToken(harness, "mmlo", {
        grant_type: "authorization_code",
        client_id: clientId,
        redirect_uri: "https://app.mmlo.app/callback",
        code,
        code_verifier: VERIFIER,
      })
    ).json();

    // Revoke 1st grant -> user still has g2, so refresh MUST still succeed with updated gv
    await harness.root.mutation(internal.grants.revoke, {
      actor: SYSTEM_ACTOR,
      grantId: g1,
    });
    const afterFirst = await postToken(harness, "mmlo", {
      grant_type: "refresh_token",
      client_id: clientId,
      refresh_token: r1,
    });
    expect(afterFirst.status).toBe(200);
    const { refresh_token: r2 } = await afterFirst.json();

    // Revoke last grant (g2) -> active refresh token MUST be revoked immediately
    await harness.root.mutation(internal.grants.revoke, {
      actor: SYSTEM_ACTOR,
      grantId: g2,
    });
    const afterLast = await postToken(harness, "mmlo", {
      grant_type: "refresh_token",
      client_id: clientId,
      refresh_token: r2,
    });
    expect(afterLast.status).toBe(400);
    expect((await afterLast.json()).error).toBe("invalid_grant");

    const logs = await harness.root.query(internal.audit.listByTenant, { tenantId });
    expect(logs.some((l) => l.action === "oidc.token_revoked")).toBe(true);
  });

  test("signOutAll revoga oidcRefreshTokens e oidcSsoSessions e impede rotação", async () => {
    const harness = createOidcTest();
    const { clientId } = await createTenantAndClient(harness, {
      slug: "mmlo",
      redirectUris: ["https://app.mmlo.app/callback"],
    });
    const user = await createVerifiedUser(harness, "signoutall@mmlo.app");
    const code = await issueAuthCode(harness, {
      slug: "mmlo",
      clientId,
      redirectUri: "https://app.mmlo.app/callback",
      asUser: user.asUser,
    });
    const { refresh_token: r1 } = await (
      await postToken(harness, "mmlo", {
        grant_type: "authorization_code",
        client_id: clientId,
        redirect_uri: "https://app.mmlo.app/callback",
        code,
        code_verifier: VERIFIER,
      })
    ).json();

    await user.asUser.mutation(api.account.sessions.signOutAll, {});

    // Refresh token e SSO session devem estar revogados no banco imediatamente
    const state = await harness.root.run(async (ctx) => {
      const rts = await ctx.db
        .query("oidcRefreshTokens")
        .withIndex("by_sessionId", (q) => q.eq("sessionId", user.sessionId))
        .collect();
      const ssos = await ctx.db
        .query("oidcSsoSessions")
        .withIndex("by_sessionId", (q) => q.eq("sessionId", user.sessionId))
        .collect();
      return { rts, ssos };
    });
    expect(state.rts.length).toBeGreaterThan(0);
    expect(state.rts.every((r) => r.status === "revoked")).toBe(true);
    expect(state.ssos.length).toBeGreaterThan(0);
    expect(state.ssos.every((s) => s.revokedAt !== undefined)).toBe(true);

    const res = await postToken(harness, "mmlo", {
      grant_type: "refresh_token",
      client_id: clientId,
      refresh_token: r1,
    });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("invalid_grant");
  });

  test("troca de senha / sessão encerrada no Convex Auth revoga refresh token e bloqueia auth code", async () => {
    const harness = createOidcTest();
    const { clientId } = await createTenantAndClient(harness, {
      slug: "mmlo",
      redirectUris: ["https://app.mmlo.app/callback"],
    });
    const user = await createVerifiedUser(harness, "pwd-session@mmlo.app");
    const code1 = await issueAuthCode(harness, {
      slug: "mmlo",
      clientId,
      redirectUri: "https://app.mmlo.app/callback",
      asUser: user.asUser,
    });
    const { refresh_token: r1 } = await (
      await postToken(harness, "mmlo", {
        grant_type: "authorization_code",
        client_id: clientId,
        redirect_uri: "https://app.mmlo.app/callback",
        code: code1,
        code_verifier: VERIFIER,
      })
    ).json();

    // Emite segundo code ainda antes de encerrar a sessão
    const code2 = await issueAuthCode(harness, {
      slug: "mmlo",
      clientId,
      redirectUri: "https://app.mmlo.app/callback",
      asUser: user.asUser,
    });

    // Encerra a sessão diretamente no Convex Auth (como ocorre em troca/recuperação de senha)
    await harness.root.run(async (ctx) => {
      await ctx.runMutation(components.auth.public.revokeSessions, {
        sessionIds: [user.sessionId],
      });
    });

    // consumeAuthCode deve falhar com invalid_grant
    const codeRes = await postToken(harness, "mmlo", {
      grant_type: "authorization_code",
      client_id: clientId,
      redirect_uri: "https://app.mmlo.app/callback",
      code: code2,
      code_verifier: VERIFIER,
    });
    expect(codeRes.status).toBe(400);
    expect((await codeRes.json()).error).toBe("invalid_grant");

    // rotateRefreshToken deve revogar a família (reason "session_ended") e falhar com invalid_grant
    const rtRes = await postToken(harness, "mmlo", {
      grant_type: "refresh_token",
      client_id: clientId,
      refresh_token: r1,
    });
    expect(rtRes.status).toBe(400);
    expect((await rtRes.json()).error).toBe("invalid_grant");

    const rts = await harness.root.run(async (ctx) =>
      ctx.db
        .query("oidcRefreshTokens")
        .withIndex("by_sessionId", (q) => q.eq("sessionId", user.sessionId))
        .collect(),
    );
    expect(rts.every((r) => r.status === "revoked" && r.revokedReason === "session_ended")).toBe(
      true,
    );
  });

  test("emite access.permissions e grants[].permissions a partir de grant legado (scopes/modifiers)", async () => {
    const harness = createOidcTest();
    const { tenantId, clientDocId, clientId } = await createTenantAndClient(harness, {
      slug: "mmlo",
      name: "Legacy App",
      signupMode: "invite",
      redirectUris: ["https://app.mmlo.app/callback"],
    });
    const user = await createVerifiedUser(harness, "legacy@mmlo.app");
    await harness.root.run(async (ctx) => {
      await ctx.db.insert("grants", {
        tenantId,
        clientId: clientDocId,
        userId: user.userId,
        profile: "admin",
        scopes: ["links:write"],
        modifiers: ["bypass_limit"],
        dimensions: [],
      });
    });

    const code = await issueAuthCode(harness, {
      slug: "mmlo",
      clientId,
      redirectUri: "https://app.mmlo.app/callback",
      asUser: user.asUser,
    });
    const tokenRes = await postToken(harness, "mmlo", {
      grant_type: "authorization_code",
      client_id: clientId,
      redirect_uri: "https://app.mmlo.app/callback",
      code,
      code_verifier: VERIFIER,
    });
    expect(tokenRes.status).toBe(200);
    const { access_token } = await tokenRes.json();
    const disc = await (
      await harness.root.fetch("/t/mmlo/.well-known/openid-configuration")
    ).json();
    const jwks = createLocalJWKSet(await (await harness.root.fetch("/t/mmlo/jwks")).json());
    const { payload } = await jwtVerify(access_token, jwks, {
      issuer: disc.issuer,
      audience: clientId,
    });
    expect(payload.access).toEqual({
      profiles: ["admin"],
      permissions: ["bypass_limit", "links:write"],
    });
    expect(payload.grants).toEqual([
      {
        profile: "admin",
        permissions: ["bypass_limit", "links:write"],
        dimensions: {},
      },
    ]);
  });
});
