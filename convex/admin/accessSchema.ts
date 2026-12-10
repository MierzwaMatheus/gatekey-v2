import { v } from "convex/values";
import { internal } from "../_generated/api";
import { mutation, query } from "../_generated/server";
import { getAccessSchema } from "../accessSchema";
import { requireClientAdmin, userActor } from "./auth";

const keyed = v.object({ key: v.string(), description: v.optional(v.string()) });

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
    profiles: v.array(
      v.object({
        key: v.string(),
        name: v.optional(v.string()),
        description: v.optional(v.string()),
        dimensions: v.array(v.string()),
        /** Modificadores que este perfil aceita. Ausente = todos os do client. */
        modifiers: v.optional(v.array(v.string())),
      }),
    ),
    scopes: v.array(keyed),
    modifiers: v.array(keyed),
    dimensions: v.array(
      v.object({
        key: v.string(),
        name: v.optional(v.string()),
        entityType: v.string(),
        dependsOn: v.optional(v.string()),
      }),
    ),
  },
  handler: async (ctx, args): Promise<number> => {
    const { userId } = await requireClientAdmin(ctx, args.clientId);
    return await ctx.runMutation(internal.accessSchema.set, {
      actor: userActor(userId),
      ...args,
    });
  },
});
