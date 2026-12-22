import { v } from "convex/values";
import type { Id } from "../_generated/dataModel";
import { mutation, query } from "../_generated/server";
import {
  addSuperAdminByEmail,
  listSuperAdmins,
  removeSuperAdmin,
  type SuperAdminRow,
} from "../superAdmins";
import { assertPermanentSession } from "../authSession";
import { requireSuperAdmin } from "./auth";

export const list = query({
  args: {},
  handler: async (ctx): Promise<SuperAdminRow[]> =>
    await listSuperAdmins(ctx, await requireSuperAdmin(ctx)),
});

export const add = mutation({
  args: { email: v.string() },
  handler: async (ctx, { email }): Promise<Id<"users">> => {
    await assertPermanentSession(ctx);
    return await addSuperAdminByEmail(ctx, await requireSuperAdmin(ctx), email);
  },
});

export const remove = mutation({
  args: { userId: v.id("users") },
  handler: async (ctx, { userId }) => {
    await removeSuperAdmin(ctx, await requireSuperAdmin(ctx), userId);
  },
});
