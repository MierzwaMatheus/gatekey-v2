// Política de MFA (#5): tenant desligado/opcional/obrigatório, super admin sempre
// obrigatório, passkey dispensa, e vale por login na central (sessão), não por app.

export type MfaPolicy = "off" | "optional" | "required";
export type SessionMfaStatus = "pending" | "enroll_required" | "verified" | "not_required";
export type LoginMethod = "emailPassword" | "emailPasskey";

const RANK: Record<MfaPolicy, number> = { off: 0, optional: 1, required: 2 };

/**
 * Política que vale para o usuário: a mais restrita entre os tenants dele.
 * Sem tenant, opcional. Super admin (ou exigência marcada no usuário): obrigatória.
 */
export function effectiveMfaPolicy(args: {
  tenantPolicies: MfaPolicy[];
  isSuperAdmin: boolean;
  forced: boolean;
}): MfaPolicy {
  if (args.isSuperAdmin || args.forced) return "required";
  if (args.tenantPolicies.length === 0) return "optional";
  return args.tenantPolicies.reduce((a, b) => (RANK[b] > RANK[a] ? b : a));
}

export function initialMfaStatus(args: {
  authMethod: LoginMethod;
  policy: MfaPolicy;
  hasTotp: boolean;
}): SessionMfaStatus {
  if (args.authMethod === "emailPasskey" || args.policy === "off") return "not_required";
  if (args.hasTotp) return "pending";
  return args.policy === "required" ? "enroll_required" : "not_required";
}
