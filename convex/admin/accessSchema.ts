import { v } from "convex/values";
import { accessSchemaFields } from "../schema/access";
import { internal } from "../_generated/api";
import { mutation, query } from "../_generated/server";
import { getAccessSchema } from "../accessSchema";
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
    return await ctx.runMutation(internal.accessSchema.set, {
      actor: userActor(userId),
      ...args,
    });
  },
});
