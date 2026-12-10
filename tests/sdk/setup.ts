import { internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { createSecondApp, grantTo, mkUser, setSchema, type MgmtApp } from "../management/setup";
import {
  createOidcTest,
  createTenantAndClient,
  TEST_ISSUER_BASE,
  type OidcTestHarness,
} from "../oidc/setup";

export { createSecondApp, grantTo, mkUser };

/**
 * Ambiente do SDK (T15): tenant `mmlo` com o app A (público) e o accessSchema de teste
 * (perfis `gerente`, `operador`, `lojista`; escopo `relatorios`).
 */
export async function createSdkEnv() {
  const harness = createOidcTest();
  const created = await createTenantAndClient(harness, {
    slug: "mmlo",
    name: "App A",
    signupMode: "invite",
    redirectUris: ["https://a.mmlo.app/cb"],
  });
  await harness.root.mutation(internal.entities.createType, {
    actor: { type: "system" },
    tenantId: created.tenantId,
    key: "loja",
    name: "loja",
  });
  await setSchema(harness, created.clientDocId);
  return { harness, app: created as MgmtApp };
}

/** Access token de usuário assinado pelo chaveiro do GateKey, como o `/token` emite. */
export async function userAccessToken(
  harness: OidcTestHarness,
  app: { slug: string; clientId: string },
  userId: Id<"users"> | string,
  opts: { ttlSeconds?: number; typ?: string; payload?: Record<string, unknown> } = {},
): Promise<string> {
  const { token } = await harness.root.action(internal.keyring.actions.sign, {
    issuer: `${TEST_ISSUER_BASE}/t/${app.slug}`,
    audience: app.clientId,
    subject: userId,
    ttlSeconds: opts.ttlSeconds ?? 300,
    typ: opts.typ ?? "at+jwt",
    payload: opts.payload ?? { gv: 1, scope: "openid profile" },
  });
  return token;
}
