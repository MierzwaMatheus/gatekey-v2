import { defineTable } from "convex/server";
import { v } from "convex/values";

export const migrationsTables = {
  /** Contas trazidas de um app que tinha login próprio (MY·SHORT, Tucano). */
  legacyImports: defineTable({
    /** E-mail normalizado (minúsculas). */
    email: v.string(),
    userId: v.id("users"),
    source: v.string(),
    importedAt: v.number(),
  }).index("by_email", ["email"]),
};
