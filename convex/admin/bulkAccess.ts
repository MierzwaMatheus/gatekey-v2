// Acesso em lote pela tela de client (admin do tenant ou super admin).
import { v } from "convex/values";
import { mutation, query } from "../_generated/server";
import {
  applyAddLines,
  applyRevokeItems,
  bulkAddLine,
  bulkRevokeItem,
  listAppAccessRows,
  previewAddLines,
  previewRevokeItems,
} from "../bulkAccess";
import { assertCanGrantProfiles, requireClientAdmin, userActor } from "./auth";

/** Quem tem acesso ao app: uma linha por grant, com os convidados. */
export const listAppAccess = query({
  args: { clientId: v.id("clients") },
  handler: async (ctx, { clientId }) => {
    const { client } = await requireClientAdmin(ctx, clientId);
    return await listAppAccessRows(ctx, client);
  },
});

export const previewAdd = query({
  args: { clientId: v.id("clients"), lines: v.array(bulkAddLine) },
  handler: async (ctx, { clientId, lines }) => {
    const { client } = await requireClientAdmin(ctx, clientId);
    return await previewAddLines(ctx, client, lines);
  },
});

export const applyAdd = mutation({
  args: { clientId: v.id("clients"), lines: v.array(bulkAddLine) },
  handler: async (ctx, { clientId, lines }) => {
    const { userId, client } = await requireClientAdmin(ctx, clientId);
    await assertCanGrantProfiles(
      ctx,
      clientId,
      lines.map((l) => l.grant.profile),
    );
    return await applyAddLines(ctx, { actor: userActor(userId), client, lines });
  },
});

export const previewRevoke = query({
  args: { clientId: v.id("clients"), items: v.array(bulkRevokeItem) },
  handler: async (ctx, { clientId, items }) => {
    const { client } = await requireClientAdmin(ctx, clientId);
    return await previewRevokeItems(ctx, client, items);
  },
});

export const applyRevoke = mutation({
  args: { clientId: v.id("clients"), items: v.array(bulkRevokeItem) },
  handler: async (ctx, { clientId, items }) => {
    const { userId, client } = await requireClientAdmin(ctx, clientId);
    return await applyRevokeItems(ctx, { actor: userActor(userId), client, items });
  },
});
