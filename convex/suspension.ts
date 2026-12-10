// Suspender e reativar uma pessoa num app (#26, Rubrica): o acesso configurado fica,
// mas login e refresh são recusados enquanto durar (usa o bloqueio por client do OIDC).
import { v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import {
  internalMutation,
  internalQuery,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { getAccessSchema } from "./accessSchema";
import { recordAudit, withAuditOrigin } from "./audit";
import { scheduleBackchannelLogout } from "./backchannel";
import { bumpGrantVersion } from "./grants";
import { fail } from "./lib/errors";
import { actor } from "./lib/validators";
import { isUserBlocked, revokeUserClientRefreshTokens } from "./oidc/store";

async function clientBlocks(ctx: QueryCtx, userId: Id<"users">, clientId: Id<"clients">) {
  return await ctx.db
    .query("oidcUserBlocks")
    .withIndex("by_user_client", (q) => q.eq("userId", userId).eq("clientId", clientId))
    .collect();
}

export async function isSuspendedIn(ctx: QueryCtx, userId: Id<"users">, clientId: Id<"clients">) {
  return (await clientBlocks(ctx, userId, clientId)).length > 0;
}

export const isSuspended = internalQuery({
  args: { userId: v.id("users"), clientId: v.id("clients") },
  handler: async (ctx, { userId, clientId }) => await isSuspendedIn(ctx, userId, clientId),
});

/** Suspender não pode deixar um perfil `atLeastOne` sem ninguém ativo. */
async function assertNotLastActiveHolder(
  ctx: MutationCtx,
  clientId: Id<"clients">,
  userId: Id<"users">,
) {
  const schema = await getAccessSchema(ctx, clientId);
  const mine = await ctx.db
    .query("grants")
    .withIndex("by_user_client", (q) => q.eq("userId", userId).eq("clientId", clientId))
    .collect();
  for (const g of mine) {
    if (!schema?.profiles.find((p) => p.key === g.profile)?.atLeastOne) continue;
    const holders = await ctx.db
      .query("grants")
      .withIndex("by_client_user", (q) => q.eq("clientId", clientId))
      .filter((q) => q.eq(q.field("profile"), g.profile))
      .collect();
    let others = false;
    for (const h of holders) {
      if (h.userId !== userId && !(await isUserBlocked(ctx, h.userId, undefined, clientId))) {
        others = true;
        break;
      }
    }
    if (!others)
      fail(
        "LAST_HOLDER",
        `O app precisa de pelo menos uma pessoa ativa com o perfil "${g.profile}".`,
      );
  }
}

export const suspend = internalMutation({
  args: {
    actor,
    auditOrigin: v.optional(v.string()),
    clientId: v.id("clients"),
    userId: v.id("users"),
    reason: v.optional(v.string()),
  },
  handler: async (ctx, { actor, auditOrigin, clientId, userId, reason }) => {
    const client = await ctx.db.get("clients", clientId);
    if (!client) fail("NOT_FOUND", "Client não existe.");
    if (await isSuspendedIn(ctx, userId, clientId)) return;
    await assertNotLastActiveHolder(ctx, clientId, userId);
    await ctx.db.insert("oidcUserBlocks", {
      userId,
      tenantId: client.tenantId,
      clientId,
      reason: reason ?? "suspended",
      blockedAt: Date.now(),
    });
    const gv = await bumpGrantVersion(ctx, userId, clientId);
    await revokeUserClientRefreshTokens(ctx, {
      userId,
      tenantId: client.tenantId,
      clientId,
      reason: "user_suspended",
    });
    await scheduleBackchannelLogout(ctx, { userId, clientId, gv });
    await recordAudit(ctx, {
      actor,
      action: "user.suspended",
      target: { type: "user", id: userId },
      tenantId: client.tenantId,
      clientId,
      details: withAuditOrigin({ reason }, auditOrigin),
    });
  },
});

export const reactivate = internalMutation({
  args: {
    actor,
    auditOrigin: v.optional(v.string()),
    clientId: v.id("clients"),
    userId: v.id("users"),
  },
  handler: async (ctx, { actor, auditOrigin, clientId, userId }) => {
    const client = await ctx.db.get("clients", clientId);
    if (!client) fail("NOT_FOUND", "Client não existe.");
    const blocks = await clientBlocks(ctx, userId, clientId);
    if (blocks.length === 0) return;
    for (const b of blocks) await ctx.db.delete("oidcUserBlocks", b._id);
    await bumpGrantVersion(ctx, userId, clientId);
    await recordAudit(ctx, {
      actor,
      action: "user.reactivated",
      target: { type: "user", id: userId },
      tenantId: client.tenantId,
      clientId,
      details: withAuditOrigin({}, auditOrigin),
    });
  },
});
