import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { hashClientSecret } from "../../convex/lib/clientSecret";
import { createAuthTest, extractEmailCode, sentEmails, sessionIdentity } from "../auth/setup";

// 32 bytes determinísticos em base64 para cifrar a chave privada no chaveiro durante testes.
export const TEST_KEK = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";
export const TEST_ISSUER_BASE = "https://auth.mmlo.app";
export const TEST_SITE_URL = "https://auth.mmlo.app";

const SYSTEM_ACTOR = { type: "system" as const };

export function createOidcTest() {
  process.env.GATEKEY_KEY_ENCRYPTION_KEY = TEST_KEK;
  process.env.ISSUER_BASE_URL = TEST_ISSUER_BASE;
  process.env.SITE_URL = TEST_SITE_URL;
  return createAuthTest();
}

export type OidcTestHarness = ReturnType<typeof createOidcTest>;

export async function createTenantAndClient(
  harness: OidcTestHarness,
  opts: {
    slug?: string;
    name?: string;
    type?: "public" | "confidential";
    secret?: string;
    redirectUris?: string[];
    postLogoutRedirectUris?: string[];
    webOrigins?: string[];
    signupMode?: "invite" | "open";
    defaultProfile?: string;
    managementScopes?: string[];
    session?: {
      accessTokenTtlSec?: number;
      refreshIdleSec?: number;
      refreshMaxSec?: number;
    };
  } = {},
) {
  const slug = opts.slug ?? "mmlo";
  const name = opts.name ?? "Client App";
  const type = opts.type ?? "public";
  const secretHash =
    type === "confidential"
      ? await hashClientSecret(opts.secret ?? "super-secret-value-123456")
      : undefined;

  const tenantId: Id<"tenants"> = await harness.root.mutation(internal.tenants.create, {
    actor: SYSTEM_ACTOR,
    slug,
    name: `Tenant ${slug}`,
  });

  const autoOpen = opts.signupMode === undefined && opts.defaultProfile === undefined;
  const signupMode = opts.signupMode ?? (autoOpen ? "open" : "invite");
  const defaultProfile = opts.defaultProfile ?? (autoOpen ? "member" : undefined);

  const clientDocId: Id<"clients"> = await harness.root.mutation(internal.clients.create, {
    actor: SYSTEM_ACTOR,
    tenantId,
    name,
    type,
    secretHash,
    redirectUris: opts.redirectUris ?? ["https://app.mmlo.app/callback"],
    postLogoutRedirectUris: opts.postLogoutRedirectUris ?? ["https://app.mmlo.app/"],
    webOrigins: opts.webOrigins,
    signupMode,
    defaultProfile,
    session: opts.session,
    managementScopes: opts.managementScopes,
  });

  if (autoOpen) {
    await harness.root.mutation(internal.accessSchema.set, {
      actor: SYSTEM_ACTOR,
      clientId: clientDocId,
      profiles: [{ key: "member", dimensions: [] }],
      scopes: [],
      modifiers: [],
      dimensions: [],
    });
  }

  const clientDoc = await harness.root.run(async (ctx) => await ctx.db.get("clients", clientDocId));
  if (!clientDoc) throw new Error("client not found after create");

  return { tenantId, clientDocId, slug, clientId: clientDoc.clientId };
}

export async function createVerifiedUser(
  harness: OidcTestHarness,
  email = "alice@mmlo.app",
  password = "correct-horse-battery-staple-42!",
) {
  const signUp = await harness.client.mutation(api.auth.signUpWithEmailPassword, {
    email,
    password,
  });
  if (!signUp.success) throw new Error("signUp failed");
  const emails = await sentEmails(harness.root);
  const lastEmail = emails[emails.length - 1];
  if (!lastEmail) throw new Error("missing verification email");
  const verified = await harness.client.mutation(api.auth.completeSignUpWithEmailPassword, {
    emailCode: extractEmailCode(lastEmail),
    browserSecret: signUp.browserSecret,
  });
  if (verified.status !== "complete") throw new Error("verify failed");

  const asUser = harness.client.withIdentity(sessionIdentity(verified.tokens));
  const session = await asUser.query(api.auth.getCurrentSession);
  if (!session) throw new Error("expected session");

  return {
    userId: verified.tokens.userId as Id<"users">,
    sessionId: session.sessionId,
    tokens: verified.tokens,
    asUser,
    email,
  };
}
