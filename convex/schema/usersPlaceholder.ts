import { defineTable } from "convex/server";
import { v } from "convex/values";

// Tabela `users` mínima só para os testes da T1 rodarem.
// Remover na integração com T4: o Convex Auth define `users` em convex/schema/auth.ts.
export const usersPlaceholderTables = {
  users: defineTable({
    email: v.optional(v.string()),
    name: v.optional(v.string()),
  }).index("email", ["email"]),
};
