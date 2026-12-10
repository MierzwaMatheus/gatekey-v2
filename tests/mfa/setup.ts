import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { base32Decode, totpAt, totpStep } from "../../convex/lib/totp";
import { createAuthTest, extractEmailCode, sentEmails, sessionIdentity } from "../auth/setup";

export const PASSWORD = "correct-horse-battery-staple-42!";
/** 32 bytes em base64url, só para teste. */
export const MFA_TEST_KEY = "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8";
export const SYSTEM = { type: "system" as const };

export type AuthTest = ReturnType<typeof createAuthTest>;
type Client = AuthTest["client"];

/** Cadastra e verifica o e-mail; devolve o userId (a sessão do cadastro é descartada). */
export async function registerUser(test: AuthTest, email: string): Promise<Id<"users">> {
  const { root, client } = test;
  const before = (await sentEmails(root)).length;
  const signUp = await client.mutation(api.auth.signUpWithEmailPassword, {
    email,
    password: PASSWORD,
  });
  if (!signUp.success) throw new Error("signUp failed");
  const emails = await sentEmails(root);
  const verified = await client.mutation(api.auth.completeSignUpWithEmailPassword, {
    emailCode: extractEmailCode(emails[before]!),
    browserSecret: signUp.browserSecret,
  });
  if (verified.status !== "complete") throw new Error("verify failed");
  return verified.tokens.userId as Id<"users">;
}

/** Login por senha; devolve o accessor autenticado e o sessionId. */
export async function signIn(
  client: Client,
  email: string,
): Promise<{ as: Client; sessionId: string; refreshToken: string }> {
  const result = await client.mutation(api.auth.signInWithEmailPassword, {
    email,
    password: PASSWORD,
  });
  if (result.status !== "complete") throw new Error("signIn failed");
  const identity = sessionIdentity(result.tokens);
  return {
    as: client.withIdentity(identity),
    sessionId: identity.subject,
    refreshToken: result.tokens.refreshToken,
  };
}

/** Código TOTP atual (ou de `offset` passos) para um segredo base32. */
export async function currentCode(secretBase32: string, offset = 0): Promise<string> {
  return await totpAt(base32Decode(secretBase32), totpStep(Date.now()) + offset);
}
