import { defineTable } from "convex/server";
import { v } from "convex/values";

export const userProfilesTables = {
  /**
   * Dados do GateKey sobre o usuário global do Convex Auth (`users`, da T4).
   * `metadata` é livre e alimenta o mapper `userAttribute` (#13).
   * Preferências (foto, tema, cor) são do user-prefs (T15), não daqui.
   */
  userProfiles: defineTable({
    userId: v.id("users"),
    metadata: v.record(v.string(), v.any()),
    updatedAt: v.number(),
  }).index("by_user", ["userId"]),
};
