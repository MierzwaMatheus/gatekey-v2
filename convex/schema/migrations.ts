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
  /** Senhas bcrypt de contas importadas; a linha some quando a senha vira argon2id. */
  legacyPasswords: defineTable({
    userId: v.id("users"),
    hash: v.string(),
  }).index("by_userId", ["userId"]),
};
