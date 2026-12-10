import { ConvexError } from "convex/values";
import { describe, expect, test } from "vitest";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import {
  createAuthTest,
  extractEmailCode,
  sentEmails,
  sessionIdentity,
} from "../../tests/auth/setup";

const PASSWORD = "correct-horse-battery-staple-42!";

async function createVerifiedUser(
  t: ReturnType<typeof createAuthTest>["client"],
  root: ReturnType<typeof createAuthTest>["root"],
  email: string,
) {
  const signUp = await t.mutation(api.auth.signUpWithEmailPassword, {
    email,
    password: PASSWORD,
  });
  if (!signUp.success) throw new Error(`signUp failed for ${email}`);
  const emails = await sentEmails(root);
  const matching = [...emails].reverse().find((e) => e.to.includes(email));
  if (!matching) throw new Error(`no verification email for ${email}`);
  const verified = await t.mutation(api.auth.completeSignUpWithEmailPassword, {
    emailCode: extractEmailCode(matching),
    browserSecret: signUp.browserSecret,
  });
  if (verified.status !== "complete") throw new Error(`verify failed for ${email}`);
  return {
    userId: verified.tokens.userId as Id<"users">,
    identity: sessionIdentity(verified.tokens),
  };
}

function errorCode(err: unknown): string | undefined {
  if (err instanceof ConvexError) {
    return (err.data as { code?: string })?.code;
  }
  return undefined;
}

describe("convex/account/sessions", () => {
  test("rejects unauthenticated and MFA-pending sessions", async () => {
    const { root, client: t } = createAuthTest();
    const user = await createVerifiedUser(t, root, "user@mmlo.app");

    try {
      await t.query(api.account.sessions.list, {});
      expect.unreachable("should reject anonymous");
    } catch (err) {
      expect(errorCode(err)).toBe("UNAUTHENTICATED");
    }

    await root.mutation(internal.authSession.setUserMfaRequired, {
      userId: user.userId,
      required: true,
    });
    const signIn = await t.mutation(api.auth.signInWithEmailPassword, {
      email: "user@mmlo.app",
      password: PASSWORD,
    });
    if (signIn.status !== "complete") throw new Error("signIn failed");
    const pendingIdentity = sessionIdentity(signIn.tokens);

    try {
      await t.withIdentity(pendingIdentity).query(api.account.sessions.list, {});
      expect.unreachable("should reject mfaPending");
    } catch (err) {
      expect(errorCode(err)).toBe("MFA_REQUIRED");
    }

    try {
      await t.withIdentity(pendingIdentity).mutation(api.account.sessions.signOutAll, {});
      expect.unreachable("should reject mfaPending on signOutAll");
    } catch (err) {
      expect(errorCode(err)).toBe("MFA_REQUIRED");
    }
  });

  test("lists current user sessions, revokes a specific session, and prevents revoking another user's session", async () => {
    const { root, client: t } = createAuthTest();
    const alice1 = await createVerifiedUser(t, root, "alice@mmlo.app");
    const bob = await createVerifiedUser(t, root, "bob@mmlo.app");

    const aliceSignIn2 = await t.mutation(api.auth.signInWithEmailPassword, {
      email: "alice@mmlo.app",
      password: PASSWORD,
    });
    if (aliceSignIn2.status !== "complete") throw new Error("alice second signIn failed");
    const alice2Identity = sessionIdentity(aliceSignIn2.tokens);

    const aliceSessions = await t.withIdentity(alice2Identity).query(api.account.sessions.list, {});
    expect(aliceSessions).toHaveLength(2);
    expect(aliceSessions.filter((s) => s.isCurrent)).toHaveLength(1);
    const otherSession = aliceSessions.find((s) => !s.isCurrent);
    expect(otherSession).toBeDefined();

    const bobSessions = await t.withIdentity(bob.identity).query(api.account.sessions.list, {});
    expect(bobSessions).toHaveLength(1);

    // Alice cannot revoke Bob's session
    try {
      await t
        .withIdentity(alice2Identity)
        .mutation(api.account.sessions.revoke, { sessionId: bobSessions[0]!.sessionId });
      expect.unreachable("should reject revoking another user's session");
    } catch (err) {
      expect(errorCode(err)).toBe("NOT_FOUND");
    }

    // Alice can revoke her other session
    const revoked = await t
      .withIdentity(alice2Identity)
      .mutation(api.account.sessions.revoke, { sessionId: otherSession!.sessionId });
    expect(revoked).toBe(true);

    const remaining = await t.withIdentity(alice2Identity).query(api.account.sessions.list, {});
    expect(remaining).toHaveLength(1);
    expect(remaining[0]!.isCurrent).toBe(true);
    expect(
      await t.withIdentity(alice1.identity).query(api.auth.isAuthenticated, {}),
    ).toBe(false);
  });

  test("signOutAll revokes all active sessions of the user", async () => {
    const { root, client: t } = createAuthTest();
    const alice1 = await createVerifiedUser(t, root, "alice-all@mmlo.app");
    const aliceSignIn2 = await t.mutation(api.auth.signInWithEmailPassword, {
      email: "alice-all@mmlo.app",
      password: PASSWORD,
    });
    if (aliceSignIn2.status !== "complete") throw new Error("alice second signIn failed");
    const alice2Identity = sessionIdentity(aliceSignIn2.tokens);

    const count = await t.withIdentity(alice2Identity).mutation(api.account.sessions.signOutAll, {});
    expect(count).toBe(2);

    expect(
      await t.withIdentity(alice1.identity).query(api.auth.isAuthenticated, {}),
    ).toBe(false);
    expect(
      await t.withIdentity(alice2Identity).query(api.auth.isAuthenticated, {}),
    ).toBe(false);
  });
});
