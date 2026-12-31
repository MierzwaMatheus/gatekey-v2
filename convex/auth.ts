import { setupConvexAuth } from "@convex-dev/auth/server";
import { setupEmailPassword } from "@convex-dev/auth/methods/email-password/server";
import { setupGoogle } from "@convex-dev/auth/methods/google/server";
import { makeFunctionReference } from "convex/server";
import { v } from "convex/values";
import { components, internal } from "./_generated/api";
import { env, query } from "./_generated/server";
import { setupEmailPasskey } from "./authPasskey";
import { setupPhoneSignIn } from "./authPhone";
import { getAuthSession, getVerifiedAuthUserId, withSessionTracking } from "./authSession";
import { vAuthMethod, vMfaStatus } from "./schema/auth";
import { passwordComponentWithLegacy } from "./legacyPasswords";
import { getPrimaryEmail } from "./lib/userEmails";

export const SITE_URL = env.SITE_URL ?? "http://localhost:5173";
export const RP_ID = env.RP_ID ?? "localhost";

const SENDER_NAME = env.SENDER_NAME ?? "GateKey";
const SENDER_EMAIL = env.SENDER_EMAIL ?? "auth@mmlo.app";
const RESEND_API_KEY = env.RESEND_API_KEY ?? "re_dev_placeholder";

const baseAuth = setupConvexAuth({
  component: components.auth,
  usersTable: "users",
});

export const { signOut, refreshSession, isAuthenticated } = baseAuth;

const auth = withSessionTracking(baseAuth);

export const {
  signUpWithEmailPassword,
  completeSignUpWithEmailPassword,
  signInWithEmailPassword,
  changePassword,
  startChangeEmail,
  completeChangeEmail,
  startPasswordRecovery,
  checkPasswordRecovery,
  completePasswordRecovery,
} = setupEmailPassword(auth, {
  component: components.authEmail,
  passwordComponent: passwordComponentWithLegacy,
  emailSender: {
    kind: "resend",
    // Passa pelo modelo em pt-BR antes do Resend (o Convex Auth só manda texto em inglês).
    // Referência por nome: `internal.emails...` aqui faria um ciclo de tipos com este arquivo.
    sendEmail: makeFunctionReference<"mutation">(
      "emails/send:authSend",
    ) as unknown as typeof components.resend.lib.sendEmail,
    apiKey: RESEND_API_KEY,
    from: `${SENDER_NAME} <${SENDER_EMAIL}>`,
  },
  urls: {
    signUp: `${SITE_URL}/validate-email`,
    changeEmail: `${SITE_URL}/confirm-email-change`,
    recovery: `${SITE_URL}/reset-password`,
  },
}).attachUserCallbacks({
  createUser: internal.users.createUser,
  onSignIn: internal.users.onSignIn,
});

/** Login com Google (#28). O retorno vem para o SPA; o callback do Google cai em `/oauth/google`. */
export const { startSignInWithGoogle, completeSignInWithGoogle } = setupGoogle(auth, {
  component: components.authGoogle,
  allowedRedirectOrigins: [new URL(SITE_URL).origin],
}).attachUserCallbacks({
  createUser: internal.users.createUserGoogle,
  onSignIn: internal.users.onSignIn,
});

export const {
  startPasskeyRegistration,
  finishPasskeyRegistration,
  listPasskeys,
  renamePasskey,
  removePasskey,
  startPasskeySignIn,
  finishPasskeySignIn,
} = setupEmailPasskey(auth, {
  rpId: RP_ID,
  rpName: SENDER_NAME,
  origin: SITE_URL,
});

/** Login do computador liberado pelo celular (#31); os outros passos ficam em `phoneLogin.ts`. */
export const { finishPhoneSignIn } = setupPhoneSignIn(auth);

/**
 * Retorna os metadados da sessão atual (incluindo estado de MFA) ou `null`.
 */
export const getCurrentSession = query({
  args: {},
  returns: v.union(
    v.object({
      sessionId: v.string(),
      userId: v.id("users"),
      email: v.union(v.string(), v.null()),
      authMethod: vAuthMethod,
      mfaStatus: vMfaStatus,
      mfaPending: v.boolean(),
      /** Sessão temporária (#31): até quando vale. */
      temporaryUntil: v.optional(v.number()),
    }),
    v.null(),
  ),
  handler: async (ctx) => {
    const session = await getAuthSession(ctx);
    if (session === null) {
      return null;
    }
    const email = await getPrimaryEmail(ctx, session.userId);
    return {
      sessionId: session.sessionId,
      userId: session.userId,
      email,
      authMethod: session.authMethod,
      mfaStatus: session.mfaStatus,
      mfaPending: session.mfaPending,
      temporaryUntil: session.temporaryUntil,
    };
  },
});

/**
 * Retorna `true` apenas quando a sessão está ativa E não pendente de MFA.
 */
export const isFullyAuthenticated = query({
  args: {},
  returns: v.boolean(),
  handler: async (ctx) => {
    return (await getVerifiedAuthUserId(ctx)) !== null;
  },
});
