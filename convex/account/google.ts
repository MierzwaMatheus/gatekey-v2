import { v } from "convex/values";
import { components } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { mutation, query, type QueryCtx } from "../_generated/server";
import { recordAudit } from "../audit";
import { requireVerifiedUser } from "../admin/auth";
import { assertPermanentSession } from "../authSession";
import { fail } from "../lib/errors";

/**
 * A conta tem outro jeito de entrar além do Google (#28)? E-mail no `authEmail` (senha ou
 * passkey por e-mail, com recuperação de senha) ou alguma passkey cadastrada.
 */
export async function hasOtherLoginMethod(ctx: QueryCtx, userId: Id<"users">): Promise<boolean> {
  const emails = await ctx.runQuery(components.authEmail.verifiedEmails.getEmails, { userId });
  if (emails.length > 0) return true;
  const passkeys = await ctx.runQuery(components.authPasskey.registration.listPasskeys, {
    userId,
  });
  return passkeys.length > 0;
}

async function googleRows(ctx: QueryCtx, userId: Id<"users">) {
  return await ctx.db
    .query("googleIdentities")
    .withIndex("by_userId", (q) => q.eq("userId", userId))
    .collect();
}

/** Google ligado à conta, com o e-mail e se dá para desconectar. */
export const status = query({
  args: {},
  returns: v.object({
    connected: v.boolean(),
    email: v.union(v.string(), v.null()),
    canDisconnect: v.boolean(),
  }),
  handler: async (ctx) => {
    const userId = await requireVerifiedUser(ctx);
    const rows = await googleRows(ctx, userId);
    return {
      connected: rows.length > 0,
      email: rows[0]?.email ?? null,
      canDisconnect: rows.length > 0 && (await hasOtherLoginMethod(ctx, userId)),
    };
  },
});

/**
 * Desliga o Google da conta. Recusa se for o único jeito de entrar (`LAST_LOGIN_METHOD`).
 * Depois disso, entrar pelo mesmo Google volta a ligar a conta pelo e-mail verificado.
 */
export const disconnect = mutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    await assertPermanentSession(ctx);
    const userId = await requireVerifiedUser(ctx);
    const rows = await googleRows(ctx, userId);
    if (rows.length === 0) return null;
    if (!(await hasOtherLoginMethod(ctx, userId))) {
      fail(
        "LAST_LOGIN_METHOD",
        "O Google é o único jeito de entrar nesta conta. Cadastre uma passkey antes.",
      );
    }
    await ctx.runMutation(components.authGoogle.provider.deleteUser, { userId });
    for (const row of rows) await ctx.db.delete("googleIdentities", row._id);
    await ctx.db.patch("users", userId, { googleLinkBlocked: true });
    await recordAudit(ctx, {
      actor: { type: "user", userId },
      action: "account.google_disconnected",
      target: { type: "user", id: userId },
    });
    return null;
  },
});

/** Botão Conectar: libera o vínculo pelo e-mail antes de a pessoa ir ao Google. */
export const allowConnect = mutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    await assertPermanentSession(ctx);
    const userId = await requireVerifiedUser(ctx);
    await ctx.db.patch("users", userId, { googleLinkBlocked: undefined });
    return null;
  },
});
