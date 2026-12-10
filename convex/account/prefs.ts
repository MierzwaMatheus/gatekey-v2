// Preferências globais do usuário na tela /conta (T15): nome, foto, tema e cor de destaque.
// Valem para a central e para os apps `shared` (e são o fallback dos `own`).
import { v } from "convex/values";
import { mutation, query } from "../_generated/server";
import { requireVerifiedUser } from "../admin/auth";
import { getPrimaryEmail } from "../lib/userEmails";
import { themePreference } from "../schema/userPrefs";
import {
  getEffectivePrefs,
  removePhoto as removePhotoRow,
  setPhoto as setPhotoRow,
  updatePrefs,
} from "../userPrefs";

export const get = query({
  args: {},
  handler: async (ctx) => {
    const userId = await requireVerifiedUser(ctx);
    const prefs = await getEffectivePrefs(ctx, userId, null);
    return { ...prefs, email: await getPrimaryEmail(ctx, userId) };
  },
});

export const update = mutation({
  args: {
    name: v.optional(v.union(v.string(), v.null())),
    theme: v.optional(v.union(themePreference, v.null())),
    accentColor: v.optional(v.union(v.string(), v.null())),
  },
  handler: async (ctx, patch) => {
    const userId = await requireVerifiedUser(ctx);
    await updatePrefs(ctx, userId, null, patch);
  },
});

export const generatePhotoUploadUrl = mutation({
  args: {},
  handler: async (ctx) => {
    await requireVerifiedUser(ctx);
    return await ctx.storage.generateUploadUrl();
  },
});

export const setPhoto = mutation({
  args: { storageId: v.id("_storage") },
  handler: async (ctx, { storageId }) => {
    const userId = await requireVerifiedUser(ctx);
    return await setPhotoRow(ctx, userId, null, storageId);
  },
});

export const removePhoto = mutation({
  args: {},
  handler: async (ctx) => {
    const userId = await requireVerifiedUser(ctx);
    await removePhotoRow(ctx, userId, null);
  },
});
