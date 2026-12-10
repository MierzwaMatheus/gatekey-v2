// Preferências do usuário para o SDK (`UserMenu`). Autenticação pelo access token do GateKey
// emitido para o app (ver lib/sdkAuth.ts); o client vem do token e o `userPrefsMode` dele decide
// onde ler e gravar.
import { v } from "convex/values";
import { mutation, query } from "../_generated/server";
import { authenticateSdkToken } from "../lib/sdkAuth";
import { getPrimaryEmail } from "../lib/userEmails";
import { prefsTargetFor } from "../lib/userPrefsRules";
import { themePreference } from "../schema/userPrefs";
import {
  getEffectivePrefs,
  removePhoto as removePhotoRow,
  setPhoto as setPhotoRow,
  updatePrefs,
} from "../userPrefs";

const token = v.string();

export const get = query({
  args: { token },
  handler: async (ctx, args) => {
    const { client, userId } = await authenticateSdkToken(ctx, args.token);
    const prefs = await getEffectivePrefs(ctx, userId, client);
    return { ...prefs, email: await getPrimaryEmail(ctx, userId) };
  },
});

export const update = mutation({
  args: {
    token,
    name: v.optional(v.union(v.string(), v.null())),
    theme: v.optional(v.union(themePreference, v.null())),
    accentColor: v.optional(v.union(v.string(), v.null())),
  },
  handler: async (ctx, { token, ...patch }) => {
    const { client, userId } = await authenticateSdkToken(ctx, token);
    await updatePrefs(ctx, userId, client, patch);
  },
});

export const generatePhotoUploadUrl = mutation({
  args: { token },
  handler: async (ctx, args) => {
    const { client } = await authenticateSdkToken(ctx, args.token);
    prefsTargetFor(client.userPrefsMode);
    return await ctx.storage.generateUploadUrl();
  },
});

export const setPhoto = mutation({
  args: { token, storageId: v.id("_storage") },
  handler: async (ctx, args) => {
    const { client, userId } = await authenticateSdkToken(ctx, args.token);
    return await setPhotoRow(ctx, userId, client, args.storageId);
  },
});

export const removePhoto = mutation({
  args: { token },
  handler: async (ctx, args) => {
    const { client, userId } = await authenticateSdkToken(ctx, args.token);
    await removePhotoRow(ctx, userId, client);
  },
});
