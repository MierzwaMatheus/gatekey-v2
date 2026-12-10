import { defineTable } from "convex/server";
import { v } from "convex/values";

export const rateLimitTables = {
  /** Contador de janela fixa por (limite, chave). */
  rateLimits: defineTable({
    name: v.string(),
    key: v.string(),
    windowStart: v.number(),
    count: v.number(),
    /** O bloqueio da janela já foi para o audit log (grava só o primeiro). */
    blockLogged: v.boolean(),
  })
    .index("by_name_key", ["name", "key"])
    .index("by_windowStart", ["windowStart"]),
};
