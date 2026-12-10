// Super admins do GateKey: quem administra todos os tenants. Usado pela tela e pelo MCP.
import type { Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { recordAudit } from "./audit";
import { fail } from "./lib/errors";
import { findUserIdByEmail, getPrimaryEmail } from "./lib/userEmails";
import { getEffectivePrefs } from "./userPrefs";

export type SuperAdminRow = {
  userId: Id<"users">;
  email: string | null;
  name: string | null;
  isYou: boolean;
};

export async function listSuperAdmins(
  ctx: QueryCtx,
  actorUserId: Id<"users">,
): Promise<SuperAdminRow[]> {
  const rows = await ctx.db.query("superAdmins").take(200);
  const out: SuperAdminRow[] = [];
  for (const row of rows) {
    out.push({
      userId: row.userId,
      email: await getPrimaryEmail(ctx, row.userId),
      name: (await getEffectivePrefs(ctx, row.userId, null)).name ?? null,
      isYou: row.userId === actorUserId,
    });
  }
  return out;
}

export async function addSuperAdminByEmail(
  ctx: MutationCtx,
  actorUserId: Id<"users">,
  email: string,
  auditOrigin?: string,
): Promise<Id<"users">> {
  const userId = await findUserIdByEmail(ctx, email.trim());
  if (!userId) {
    fail(
      "USER_NOT_FOUND",
      "Ninguém com esse e-mail tem conta no GateKey. Peça para a pessoa se cadastrar antes.",
    );
  }
  const existing = await ctx.db
    .query("superAdmins")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .unique();
  if (!existing) {
    await ctx.db.insert("superAdmins", { userId });
    await recordAudit(ctx, {
      actor: { type: "user", userId: actorUserId },
      action: "superadmin.added",
      target: { type: "user", id: userId },
      details: auditOrigin ? { origin: auditOrigin } : undefined,
    });
  }
  return userId;
}

export async function removeSuperAdmin(
  ctx: MutationCtx,
  actorUserId: Id<"users">,
  userId: Id<"users">,
  auditOrigin?: string,
): Promise<void> {
  const row = await ctx.db
    .query("superAdmins")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .unique();
  if (!row) return;
  if ((await ctx.db.query("superAdmins").take(2)).length < 2) {
    fail("LAST_SUPER_ADMIN", "O GateKey precisa de pelo menos um super admin.");
  }
  await ctx.db.delete(row._id);
  await recordAudit(ctx, {
    actor: { type: "user", userId: actorUserId },
    action: "superadmin.removed",
    target: { type: "user", id: userId },
    details: auditOrigin ? { origin: auditOrigin } : undefined,
  });
}
