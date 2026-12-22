// MFA obrigatório por app (#30): a chave do client só vale com o tenant em MFA opcional.
// Passa quem verificou o código na sessão, entrou por passkey, pelo celular (#31) ou pelo Google (#28).
import type { MfaPolicy, SessionMfaStatus } from "./mfaPolicy";

type AppMfaClient = { requireMfa?: boolean };
type AppMfaTenant = { mfaPolicy: MfaPolicy };
type AppMfaSession = { authMethod?: string; mfaStatus?: SessionMfaStatus } | null | undefined;

export type AppMfaLockReason = "tenant_off" | "tenant_required";

/** A chave "Exigir MFA neste app" está valendo? */
export function isAppMfaActive(client: AppMfaClient, tenant: AppMfaTenant): boolean {
  return client.requireMfa === true && tenant.mfaPolicy === "optional";
}

/** A sessão cumpre a exigência de MFA do app? */
export function meetsAppMfa(
  client: AppMfaClient,
  tenant: AppMfaTenant,
  session: AppMfaSession,
): boolean {
  if (!isAppMfaActive(client, tenant)) return true;
  if (!session) return false;
  if (["emailPasskey", "google", "phone"].includes(session.authMethod ?? "")) return true;
  return session.mfaStatus === "verified";
}

/** Por que a chave fica sem efeito (para o painel), ou `null` se ela vale. */
export function appMfaLockReason(tenant: AppMfaTenant): AppMfaLockReason | null {
  if (tenant.mfaPolicy === "off") return "tenant_off";
  if (tenant.mfaPolicy === "required") return "tenant_required";
  return null;
}
