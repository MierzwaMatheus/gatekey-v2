import { describe, expect, test } from "vitest";
import { internal } from "../_generated/api";
import crons from "../crons";
import { createOidcTest, createTenantAndClient, createVerifiedUser } from "../../tests/oidc/setup";

describe("OIDC expired records purge and cron", () => {
  test("purges expired auth requests, auth codes and refresh tokens while keeping active ones", async () => {
    const harness = createOidcTest();
    const { tenantId, clientDocId, clientId } = await createTenantAndClient(harness, {
      slug: "mmlo",
      name: "Purge App",
    });
    const user = await createVerifiedUser(harness, "purge@mmlo.app");
    const now = Date.now();

    await harness.root.run(async (ctx) => {
      // Expired + active oidcAuthRequests
      await ctx.db.insert("oidcAuthRequests", {
        requestId: "req-expired",
        tenantId,
        tenantSlug: "mmlo",
        clientDocId,
        clientId,
        redirectUri: "https://app.mmlo.app/callback",
        scope: "openid",
        status: "pending",
        createdAt: now - 20_000,
        expiresAt: now - 10_000,
      });
      await ctx.db.insert("oidcAuthRequests", {
        requestId: "req-active",
        tenantId,
        tenantSlug: "mmlo",
        clientDocId,
        clientId,
        redirectUri: "https://app.mmlo.app/callback",
        scope: "openid",
        status: "pending",
        createdAt: now,
        expiresAt: now + 60_000,
      });

      // Expired + active oidcAuthCodes
      await ctx.db.insert("oidcAuthCodes", {
        codeHash: "code-expired",
        tenantId,
        clientId: clientDocId,
        userId: user.userId,
        sessionId: user.sessionId,
        redirectUri: "https://app.mmlo.app/callback",
        scope: "openid",
        authTime: Math.floor(now / 1000),
        createdAt: now - 120_000,
        expiresAt: now - 60_000,
      });
      await ctx.db.insert("oidcAuthCodes", {
        codeHash: "code-active",
        tenantId,
        clientId: clientDocId,
        userId: user.userId,
        sessionId: user.sessionId,
        redirectUri: "https://app.mmlo.app/callback",
        scope: "openid",
        authTime: Math.floor(now / 1000),
        createdAt: now,
        expiresAt: now + 60_000,
      });

      // Expired + active oidcRefreshTokens
      await ctx.db.insert("oidcRefreshTokens", {
        tokenHash: "ref-expired",
        familyId: "fam-1",
        tenantId,
        clientId: clientDocId,
        userId: user.userId,
        sessionId: user.sessionId,
        scope: "openid",
        status: "active",
        createdAt: now - 100_000,
        idleExpiresAt: now - 50_000,
        absoluteExpiresAt: now - 10_000,
      });
      await ctx.db.insert("oidcRefreshTokens", {
        tokenHash: "ref-active",
        familyId: "fam-2",
        tenantId,
        clientId: clientDocId,
        userId: user.userId,
        sessionId: user.sessionId,
        scope: "openid",
        status: "active",
        createdAt: now,
        idleExpiresAt: now + 60_000,
        absoluteExpiresAt: now + 120_000,
      });
    });

    const deleted = await harness.root.mutation(internal.oidc.store.purgeExpired, {});
    expect(deleted).toEqual({
      authRequests: 1,
      authCodes: 1,
      refreshTokens: 1,
    });

    const remaining = await harness.root.run(async (ctx) => ({
      requests: await ctx.db.query("oidcAuthRequests").collect(),
      codes: await ctx.db.query("oidcAuthCodes").collect(),
      tokens: await ctx.db.query("oidcRefreshTokens").collect(),
    }));
    expect(remaining.requests.map((r) => r.requestId)).toEqual(["req-active"]);
    expect(remaining.codes.map((c) => c.codeHash)).toEqual(["code-active"]);
    expect(remaining.tokens.map((t) => t.tokenHash)).toEqual(["ref-active"]);
  });

  test("registers daily cron without removing existing crons", () => {
    expect(crons.crons["purge expired oidc records"]).toBeDefined();
    expect(crons.crons["rotate signing keys"]).toBeDefined();
    expect(crons.crons["expire overdue invites"]).toBeDefined();
    expect(crons.crons["purge expired audit log"]).toBeDefined();
    expect(crons.crons["purge expired rate limits"]).toBeDefined();
  });
});
