import type { Doc } from "../_generated/dataModel";
import { fail } from "./errors";

/**
 * O app aceita login com Google (#28)? Só com a chave ligada E o tenant sem MFA obrigatório.
 * Se o tenant passar a exigir MFA depois, a chave deixa de valer sem precisar mexer no app.
 */
export function isGoogleAllowed(
  client: Pick<Doc<"clients">, "allowGoogleLogin">,
  tenant: Pick<Doc<"tenants">, "mfaPolicy">,
): boolean {
  return client.allowGoogleLogin === true && tenant.mfaPolicy !== "required";
}

/** Recusa ligar a chave num tenant que exige MFA. */
export function assertCanEnableGoogle(tenant: Pick<Doc<"tenants">, "mfaPolicy">): void {
  if (tenant.mfaPolicy === "required") {
    fail(
      "GOOGLE_BLOCKED_BY_TENANT_MFA",
      "O tenant exige MFA: o login com Google não pode ser ligado nos apps dele.",
    );
  }
}
