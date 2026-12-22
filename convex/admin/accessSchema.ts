import { v } from "convex/values";
import { accessSchemaFields } from "../schema/access";
import { internal } from "../_generated/api";
import { mutation, query } from "../_generated/server";
import { getAccessSchema } from "../accessSchema";
import { assertPermanentSession } from "../authSession";
import { requireClientAdmin, userActor } from "./auth";

export const get = query({
  args: { clientId: v.id("clients") },
  handler: async (ctx, { clientId }) => {
    await requireClientAdmin(ctx, clientId);
    return await getAccessSchema(ctx, clientId);
  },
});

export const set = mutation({
  args: {
    clientId: v.id("clients"),
    ...accessSchemaFields,
  },
  handler: async (ctx, args): Promise<number> => {
    const { userId } = await requireClientAdmin(ctx, args.clientId);
    // Ligar a gestão de pessoas num perfil promove quem já o tem (#31).
    const current = await getAccessSchema(ctx, args.clientId);
    const managers = new Set(current?.profiles.filter((p) => p.managesUsers).map((p) => p.key));
    if (args.profiles.some((p) => p.managesUsers && !managers.has(p.key))) {
      await assertPermanentSession(ctx);
    }
    return await ctx.runMutation(internal.accessSchema.set, {
      actor: userActor(userId),
      ...args,
    });
  },
});
