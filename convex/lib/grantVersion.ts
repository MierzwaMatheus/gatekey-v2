// Versão do acesso (`gv`) de uma pessoa num client. Fica fora de grants.ts para quem
// precisa dela (oidc/store, backchannel) não criar ciclo de importação com os grants.
import type { Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";

export async function readGrantVersion(
  ctx: QueryCtx,
  userId: Id<"users">,
  clientId: Id<"clients">,
) {
  return await ctx.db
    .query("grantVersions")
    .withIndex("by_user_client", (q) => q.eq("userId", userId).eq("clientId", clientId))
    .unique();
}

/** Sobe o `gv` do usuário no client. Chame em toda mudança que deve invalidar o token. */
export async function bumpGrantVersion(
  ctx: MutationCtx,
  userId: Id<"users">,
  clientId: Id<"clients">,
): Promise<number> {
  const row = await readGrantVersion(ctx, userId, clientId);
  if (row) {
    const gv = row.gv + 1;
    await ctx.db.patch("grantVersions", row._id, { gv });
    return gv;
  }
  await ctx.db.insert("grantVersions", { userId, clientId, gv: 1 });
  return 1;
}
