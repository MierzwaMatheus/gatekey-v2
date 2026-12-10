import { describe, expect, test } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { createAuthTest, extractEmailCode, sentEmails, sessionIdentity } from "../tests/auth/setup";
import {
  buildAuthenticationResponse,
  buildRegistrationResponse,
  generateTestPasskey,
} from "../tests/auth/webauthnFixture";

const STRONG_PASSWORD = "correct-horse-battery-staple-42!";
const NEW_PASSWORD = "another-strong-password-99!";

describe("email + password authentication", () => {
  test("sign up sends verification email via Resend and blocks sign-in until verified", async () => {
    const { root, client: t } = createAuthTest();

    const signUp = await t.mutation(api.auth.signUpWithEmailPassword, {
      email: "alice@mmlo.app",
      password: STRONG_PASSWORD,
    });
    expect(signUp.success).toBe(true);
    if (!signUp.success) throw new Error("expected signUp success");

    const emails = await sentEmails(root);
    expect(emails).toHaveLength(1);
    expect(emails[0]?.to).toEqual(["alice@mmlo.app"]);
    expect(emails[0]?.from).toContain("GateKey");

    // Before verification, sign-in must fail
    const beforeVerify = await t.mutation(api.auth.signInWithEmailPassword, {
      email: "alice@mmlo.app",
      password: STRONG_PASSWORD,
    });
    expect(beforeVerify.status).toBe("error");

    // Complete email verification using code from Resend email + browserSecret
    const emailCode = extractEmailCode(emails[0]!);
    const verified = await t.mutation(api.auth.completeSignUpWithEmailPassword, {
      emailCode,
      browserSecret: signUp.browserSecret,
    });
    expect(verified.status).toBe("complete");
    if (verified.status !== "complete") {
      throw new Error("expected complete sign-up");
    }

    const asAlice = t.withIdentity(sessionIdentity(verified.tokens));
    expect(await asAlice.query(api.auth.isAuthenticated)).toBe(true);
    const session = await asAlice.query(api.auth.getCurrentSession);
    expect(session).toMatchObject({
      userId: verified.tokens.userId,
      email: "alice@mmlo.app",
      authMethod: "emailPassword",
      mfaStatus: "not_required",
      mfaPending: false,
    });
  });

  test("sign in rejects wrong password and succeeds with right password", async () => {
    const { root, client: t } = createAuthTest();

    const signUp = await t.mutation(api.auth.signUpWithEmailPassword, {
      email: "bob@mmlo.app",
      password: STRONG_PASSWORD,
    });
    if (!signUp.success) throw new Error("signUp failed");
    const [verificationEmail] = await sentEmails(root);
    const verified = await t.mutation(api.auth.completeSignUpWithEmailPassword, {
      emailCode: extractEmailCode(verificationEmail!),
      browserSecret: signUp.browserSecret,
    });
    if (verified.status !== "complete") throw new Error("verify failed");

    const wrong = await t.mutation(api.auth.signInWithEmailPassword, {
      email: "bob@mmlo.app",
      password: "wrong-password-123456!",
    });
    expect(wrong).toEqual({
      status: "error",
      userError: { error: "INVALID_CREDENTIALS" },
    });

    const right = await t.mutation(api.auth.signInWithEmailPassword, {
      email: "bob@mmlo.app",
      password: STRONG_PASSWORD,
    });
    expect(right.status).toBe("complete");
    if (right.status !== "complete") throw new Error("expected signIn ok");

    const asBob = t.withIdentity(sessionIdentity(right.tokens));
    expect(await asBob.query(api.auth.isAuthenticated)).toBe(true);
  });

  test("password reset sends recovery email via Resend and updates password", async () => {
    const { root, client: t } = createAuthTest();

    const signUp = await t.mutation(api.auth.signUpWithEmailPassword, {
      email: "carol@mmlo.app",
      password: STRONG_PASSWORD,
    });
    if (!signUp.success) throw new Error("signUp failed");
    const [verificationEmail] = await sentEmails(root);
    const verified = await t.mutation(api.auth.completeSignUpWithEmailPassword, {
      emailCode: extractEmailCode(verificationEmail!),
      browserSecret: signUp.browserSecret,
    });
    if (verified.status !== "complete") throw new Error("verify failed");

    const recovery = await t.mutation(api.auth.startPasswordRecovery, {
      email: "carol@mmlo.app",
    });
    expect(recovery.success).toBe(true);
    if (!recovery.success) throw new Error("recovery start failed");

    const emails = await sentEmails(root);
    expect(emails).toHaveLength(2);
    const recoveryEmail = emails[1]!;
    expect(recoveryEmail.to).toEqual(["carol@mmlo.app"]);
    const recoveryCode = extractEmailCode(recoveryEmail);

    const check = await t.query(api.auth.checkPasswordRecovery, {
      emailCode: recoveryCode,
      browserSecret: recovery.browserSecret,
    });
    expect(check).toEqual({ success: true });

    const reset = await t.mutation(api.auth.completePasswordRecovery, {
      emailCode: recoveryCode,
      browserSecret: recovery.browserSecret,
      newPassword: NEW_PASSWORD,
    });
    expect(reset.status).toBe("complete");

    // Old password must no longer work
    const oldLogin = await t.mutation(api.auth.signInWithEmailPassword, {
      email: "carol@mmlo.app",
      password: STRONG_PASSWORD,
    });
    expect(oldLogin).toEqual({
      status: "error",
      userError: { error: "INVALID_CREDENTIALS" },
    });

    // New password must work
    const newLogin = await t.mutation(api.auth.signInWithEmailPassword, {
      email: "carol@mmlo.app",
      password: NEW_PASSWORD,
    });
    expect(newLogin.status).toBe("complete");
  });
});

describe("MFA extension point (pending session)", () => {
  test("password sign-in enters mfa pending state when user requires MFA and unlocks after markSessionMfaVerified", async () => {
    const { root, client: t } = createAuthTest();

    const signUp = await t.mutation(api.auth.signUpWithEmailPassword, {
      email: "dave@mmlo.app",
      password: STRONG_PASSWORD,
    });
    if (!signUp.success) throw new Error("signUp failed");
    const [verificationEmail] = await sentEmails(root);
    const verified = await t.mutation(api.auth.completeSignUpWithEmailPassword, {
      emailCode: extractEmailCode(verificationEmail!),
      browserSecret: signUp.browserSecret,
    });
    if (verified.status !== "complete") throw new Error("verify failed");

    const userId = verified.tokens.userId as Id<"users">;

    // Simulate T6 enabling MFA requirement for this user
    await t.mutation(internal.authSession.setUserMfaRequired, {
      userId,
      required: true,
    });

    const signIn = await t.mutation(api.auth.signInWithEmailPassword, {
      email: "dave@mmlo.app",
      password: STRONG_PASSWORD,
    });
    expect(signIn.status).toBe("complete");
    if (signIn.status !== "complete") throw new Error("signIn failed");

    const identity = sessionIdentity(signIn.tokens);
    const asDave = t.withIdentity(identity);

    // Session exists (so MFA challenge can be submitted), but is NOT fully valid yet
    expect(await asDave.query(api.auth.isAuthenticated)).toBe(true);
    expect(await asDave.query(api.auth.isFullyAuthenticated)).toBe(false);
    expect(await asDave.query(api.auth.getCurrentSession)).toMatchObject({
      sessionId: identity.subject,
      userId,
      authMethod: "emailPassword",
      // Exigido e ainda sem TOTP: precisa cadastrar antes de seguir (T6).
      mfaStatus: "enroll_required",
      mfaPending: true,
    });

    // T6 marks MFA verified for this session
    const marked = await t.mutation(internal.authSession.markSessionMfaVerified, {
      sessionId: identity.subject,
    });
    expect(marked).toBe(true);

    expect(await asDave.query(api.auth.isFullyAuthenticated)).toBe(true);
    expect(await asDave.query(api.auth.getCurrentSession)).toMatchObject({
      sessionId: identity.subject,
      userId,
      authMethod: "emailPassword",
      mfaStatus: "verified",
      mfaPending: false,
    });

    // Sign out invalidates the session completely
    await asDave.mutation(api.auth.signOut, {
      refreshToken: signIn.tokens.refreshToken,
    });
    expect(await asDave.query(api.auth.isAuthenticated)).toBe(false);
    expect(await asDave.query(api.auth.isFullyAuthenticated)).toBe(false);
    expect(await asDave.query(api.auth.getCurrentSession)).toBeNull();
  });
});

describe("passkey (WebAuthn) registration and sign-in", () => {
  test("authenticated user can register, list, rename, sign in with passkey, and bypass MFA", async () => {
    const { root, client: t } = createAuthTest();

    // 1. Create and verify user via email + password
    const signUp = await t.mutation(api.auth.signUpWithEmailPassword, {
      email: "eve@mmlo.app",
      password: STRONG_PASSWORD,
    });
    if (!signUp.success) throw new Error("signUp failed");
    const [verificationEmail] = await sentEmails(root);
    const verified = await t.mutation(api.auth.completeSignUpWithEmailPassword, {
      emailCode: extractEmailCode(verificationEmail!),
      browserSecret: signUp.browserSecret,
    });
    if (verified.status !== "complete") throw new Error("verify failed");

    const userId = verified.tokens.userId as Id<"users">;
    const asEve = t.withIdentity(sessionIdentity(verified.tokens));

    // 2. Register passkey while authenticated
    const startReg = await asEve.mutation(api.auth.startPasskeyRegistration, {});
    expect(startReg.success).toBe(true);
    if (!startReg.success) throw new Error("startPasskeyRegistration failed");
    expect(startReg.options.rp.id).toBe("localhost");
    expect(startReg.options.user.name).toBe("eve@mmlo.app");

    const credential = await generateTestPasskey();
    const regResponse = await buildRegistrationResponse({
      credential,
      challenge: startReg.options.challenge,
    });

    const finishReg = await asEve.mutation(api.auth.finishPasskeyRegistration, {
      response: regResponse,
      name: "MacBook Touch ID",
    });
    expect(finishReg.success).toBe(true);
    if (!finishReg.success) throw new Error("finishPasskeyRegistration failed");

    const listed = await asEve.query(api.auth.listPasskeys, {});
    expect(listed).toHaveLength(1);
    expect(listed[0]?.name).toBe("MacBook Touch ID");

    const renamed = await asEve.mutation(api.auth.renamePasskey, {
      passkeyId: finishReg.passkeyId,
      name: "Work Laptop",
    });
    expect(renamed).toEqual({ success: true });
    const listedAfterRename = await asEve.query(api.auth.listPasskeys, {});
    expect(listedAfterRename[0]?.name).toBe("Work Laptop");

    // 3. Enable MFA requirement on user: passkey sign-in MUST still bypass MFA
    await t.mutation(internal.authSession.setUserMfaRequired, {
      userId,
      required: true,
    });

    // 4. Sign in with passkey (discoverable / no email required)
    const startAuth = await t.mutation(api.auth.startPasskeySignIn, {});
    expect(startAuth.success).toBe(true);
    if (!startAuth.success) throw new Error("startPasskeySignIn failed");

    const authResponse = await buildAuthenticationResponse({
      credential,
      challenge: startAuth.options.challenge,
      userHandle: startReg.options.user.id,
    });

    const finishAuth = await t.mutation(api.auth.finishPasskeySignIn, {
      response: authResponse,
    });
    expect(finishAuth.status).toBe("complete");
    if (finishAuth.status !== "complete") {
      throw new Error("finishPasskeySignIn failed");
    }

    const asEvePasskey = t.withIdentity(sessionIdentity(finishAuth.tokens));
    expect(await asEvePasskey.query(api.auth.isAuthenticated)).toBe(true);
    expect(await asEvePasskey.query(api.auth.isFullyAuthenticated)).toBe(true);
    expect(await asEvePasskey.query(api.auth.getCurrentSession)).toMatchObject({
      userId,
      email: "eve@mmlo.app",
      authMethod: "emailPasskey",
      mfaStatus: "not_required",
      mfaPending: false,
    });

    // 5. Sign in with passkey scoped by email
    const startByEmail = await t.mutation(api.auth.startPasskeySignIn, {
      email: "eve@mmlo.app",
    });
    expect(startByEmail.success).toBe(true);
    if (!startByEmail.success) throw new Error("startByEmail failed");
    expect(startByEmail.options.allowCredentials).toHaveLength(1);

    const authByEmailResponse = await buildAuthenticationResponse({
      credential,
      challenge: startByEmail.options.challenge,
      userHandle: startReg.options.user.id,
    });
    const finishByEmail = await t.mutation(api.auth.finishPasskeySignIn, {
      response: authByEmailResponse,
    });
    expect(finishByEmail.status).toBe("complete");

    // 6. Remove passkey
    const removed = await asEvePasskey.mutation(api.auth.removePasskey, {
      passkeyId: finishReg.passkeyId,
    });
    expect(removed).toEqual({ success: true });
    expect(await asEvePasskey.query(api.auth.listPasskeys, {})).toHaveLength(0);
  });

  test("rejects passkey registration when session is MFA-pending and rejects wrong origin", async () => {
    const { root, client: t } = createAuthTest();

    const signUp = await t.mutation(api.auth.signUpWithEmailPassword, {
      email: "frank@mmlo.app",
      password: STRONG_PASSWORD,
    });
    if (!signUp.success) throw new Error("signUp failed");
    const [verificationEmail] = await sentEmails(root);
    const verified = await t.mutation(api.auth.completeSignUpWithEmailPassword, {
      emailCode: extractEmailCode(verificationEmail!),
      browserSecret: signUp.browserSecret,
    });
    if (verified.status !== "complete") throw new Error("verify failed");

    const userId = verified.tokens.userId as Id<"users">;
    await t.mutation(internal.authSession.setUserMfaRequired, {
      userId,
      required: true,
    });

    const pendingSignIn = await t.mutation(api.auth.signInWithEmailPassword, {
      email: "frank@mmlo.app",
      password: STRONG_PASSWORD,
    });
    if (pendingSignIn.status !== "complete") throw new Error("signIn failed");

    const asPending = t.withIdentity(sessionIdentity(pendingSignIn.tokens));
    const blockedReg = await asPending.mutation(api.auth.startPasskeyRegistration, {});
    expect(blockedReg).toEqual({
      success: false,
      userError: { error: "NOT_LOGGED_IN" },
    });

    // After MFA is verified, wrong origin must still be rejected by WebAuthn check
    await t.mutation(internal.authSession.markSessionMfaVerified, {
      sessionId: sessionIdentity(pendingSignIn.tokens).subject,
    });
    const startReg = await asPending.mutation(api.auth.startPasskeyRegistration, {});
    if (!startReg.success) throw new Error("expected startReg ok");

    const credential = await generateTestPasskey();
    const badOriginResponse = await buildRegistrationResponse({
      credential,
      challenge: startReg.options.challenge,
      origin: "https://evil.example",
    });
    const finishBad = await asPending.mutation(api.auth.finishPasskeyRegistration, {
      response: badOriginResponse,
    });
    expect(finishBad.success).toBe(false);
  });

  test("sessão sem linha em authSessionStates falha fechada como mfaStatus=pending", async () => {
    const { root, client: t } = createAuthTest();
    const signUp = await t.mutation(api.auth.signUpWithEmailPassword, {
      email: "failclosed@mmlo.app",
      password: STRONG_PASSWORD,
    });
    if (!signUp.success) throw new Error("signUp failed");
    const [verificationEmail] = await sentEmails(root);
    const verified = await t.mutation(api.auth.completeSignUpWithEmailPassword, {
      emailCode: extractEmailCode(verificationEmail!),
      browserSecret: signUp.browserSecret,
    });
    if (verified.status !== "complete") throw new Error("verify failed");

    const identity = sessionIdentity(verified.tokens);
    const asUser = t.withIdentity(identity);

    // Remove o registro de authSessionStates para simular estado ausente
    await root.run(async (ctx) => {
      const row = await ctx.db
        .query("authSessionStates")
        .withIndex("by_sessionId", (q) => q.eq("sessionId", identity.subject))
        .unique();
      if (row) await ctx.db.delete("authSessionStates", row._id);
    });

    const session = await asUser.query(api.auth.getCurrentSession, {});
    expect(session?.mfaStatus).toBe("pending");
    expect(session?.mfaPending).toBe(true);
    expect(await asUser.query(api.auth.isFullyAuthenticated, {})).toBe(false);
  });
});
