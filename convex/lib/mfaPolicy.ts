// Política de MFA (#5): tenant desligado/opcional/obrigatório, super admin sempre
// obrigatório, passkey dispensa, e vale por login na central (sessão), não por app.
import type { GenericDatabaseReader } from "convex/server";
import type { DataModel, Id } from "../_generated/dataModel";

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
  if (args.authMethod === "emailPasskey") return "not_required";
  // Quem cadastrou TOTP tem o código pedido sempre, mesmo com a política desligada.
  if (args.hasTotp) return "pending";
  if (args.policy === "off") return "not_required";
  return args.policy === "required" ? "enroll_required" : "not_required";
}

/** Lê do banco os tenants do usuário (membro ou com grant), super admin e a flag. */
export async function loadUserMfaPolicy(
  db: GenericDatabaseReader<DataModel>,
  userId: Id<"users">,
): Promise<MfaPolicy> {
  const tenantIds = new Set<Id<"tenants">>();
  const memberships = await db
    .query("tenantMembers")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .collect();
  for (const m of memberships) tenantIds.add(m.tenantId);
  const grants = await db
    .query("grants")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .collect();
  for (const g of grants) tenantIds.add(g.tenantId);

  const tenantPolicies: MfaPolicy[] = [];
  for (const id of tenantIds) {
    const tenant = await db.get("tenants", id);
    if (tenant) tenantPolicies.push(tenant.mfaPolicy);
  }
  const isSuperAdmin =
    (await db
      .query("superAdmins")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .unique()) !== null;
  const user = await db.get("users", userId);
  return effectiveMfaPolicy({ tenantPolicies, isSuperAdmin, forced: user?.mfaRequired === true });
}

/** O usuário tem TOTP ativo (cadastro confirmado)? */
export async function hasActiveTotp(
  db: GenericDatabaseReader<DataModel>,
  userId: Id<"users">,
): Promise<boolean> {
  const row = await db
    .query("mfaTotp")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .unique();
  return row?.status === "active";
}
