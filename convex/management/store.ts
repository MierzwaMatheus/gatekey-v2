import { v } from "convex/values";
import { isSuspendedIn } from "../suspension";
import { internalQuery } from "../_generated/server";
import { getPrimaryEmail } from "../lib/userEmails";

// Buscas por id de texto (vem da URL). Sempre ancoradas no tenant ou no client do token:
// id de outro tenant/client é indistinguível de id que não existe.

export const getEntity = internalQuery({
  args: { tenantId: v.id("tenants"), id: v.string() },
  handler: async (ctx, { tenantId, id }) => {
    const entityId = ctx.db.normalizeId("entities", id);
    if (!entityId) return null;
    const entity = await ctx.db.get("entities", entityId);
    return entity && entity.tenantId === tenantId ? entity : null;
  },
});

export const getInvite = internalQuery({
  args: { clientId: v.id("clients"), id: v.string() },
  handler: async (ctx, { clientId, id }) => {
    const inviteId = ctx.db.normalizeId("invites", id);
    if (!inviteId) return null;
    const invite = await ctx.db.get("invites", inviteId);
    return invite && invite.clientId === clientId ? invite : null;
  },
});

export const getGrant = internalQuery({
  args: { clientId: v.id("clients"), id: v.string() },
  handler: async (ctx, { clientId, id }) => {
    const grantId = ctx.db.normalizeId("grants", id);
    if (!grantId) return null;
    const grant = await ctx.db.get("grants", grantId);
    return grant && grant.clientId === clientId ? grant : null;
  },
});

/** Id de usuário de texto → id válido de usuário existente, ou `null`. */
export const resolveUser = internalQuery({
  args: { id: v.string() },
  handler: async (ctx, { id }) => {
    const userId = ctx.db.normalizeId("users", id);
    if (!userId) return null;
    return (await ctx.db.get("users", userId)) ? userId : null;
  },
});

/** Grants de um usuário no client (usado em `GET /grants?userId=`). */
export const grantsOfUser = internalQuery({
  args: { clientId: v.id("clients"), userId: v.id("users") },
  handler: async (ctx, { clientId, userId }) => {
    const grants = await ctx.db
      .query("grants")
      .withIndex("by_user_client", (q) => q.eq("userId", userId).eq("clientId", clientId))
      .collect();
    return {
      userId,
      email: await getPrimaryEmail(ctx, userId),
      grants,
      suspended: await isSuspendedIn(ctx, userId, clientId),
    };
  },
});
