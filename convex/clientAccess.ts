// Situação do usuário em cada client (tabela `clientAccess`). Só helpers; as funções
// de aprovar/recusar ficam em `access.ts`.
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import type { Actor } from "./lib/validators";

export async function getClientAccess(
  ctx: QueryCtx,
  userId: Id<"users">,
  clientId: Id<"clients">,
): Promise<Doc<"clientAccess"> | null> {
  return await ctx.db
    .query("clientAccess")
    .withIndex("by_user_client", (q) => q.eq("userId", userId).eq("clientId", clientId))
    .unique();
}

/** Marca o usuário como aprovado no client (chamada a cada grant concedido). */
export async function markAccessApproved(
  ctx: MutationCtx,
  client: Doc<"clients">,
  userId: Id<"users">,
  by: Actor,
): Promise<void> {
  const row = await getClientAccess(ctx, userId, client._id);
  if (row?.status === "approved") return;
  const decision = { status: "approved" as const, decidedAt: Date.now(), decidedBy: by };
  if (row) {
    await ctx.db.patch("clientAccess", row._id, decision);
  } else {
    await ctx.db.insert("clientAccess", {
      tenantId: client.tenantId,
      clientId: client._id,
      userId,
      ...decision,
    });
  }
}
