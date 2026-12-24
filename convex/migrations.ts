// Importação de contas de apps que tinham login próprio. A senha antiga entra depois, pelo
// script `scripts/migrate-legacy-auth` (o hash vai direto para o componente de senha).
import { v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import { internalMutation } from "./_generated/server";
import { normalizeEmail } from "./lib/emails";
import { addEmailOwner, findUserIdByEmail } from "./lib/userEmails";
import { updatePrefs } from "./userPrefs";

/**
 * Cria (ou acha) a conta do GateKey para um e-mail vindo de outro app.
 * - `created: false` → o e-mail já tem conta verificada no GateKey: não mexer na senha.
 * - `created: true` → conta nova (ou já criada por esta importação e ainda sem e-mail).
 */
export const createLegacyUser = internalMutation({
  args: { email: v.string(), name: v.optional(v.string()), source: v.optional(v.string()) },
  handler: async (
    ctx,
    { email, name, source },
  ): Promise<{ userId: Id<"users">; created: boolean }> => {
    const normalized = normalizeEmail(email);
    const existing = await findUserIdByEmail(ctx, normalized);
    if (existing) return { userId: existing, created: false };

    const previous = await ctx.db
      .query("legacyImports")
      .withIndex("by_email", (q) => q.eq("email", normalized))
      .unique();
    if (previous) {
      await addEmailOwner(ctx, previous.userId, normalized);
      return { userId: previous.userId, created: true };
    }

    const userId = await ctx.db.insert("users", { createdAt: Date.now() });
    if (name?.trim()) await updatePrefs(ctx, userId, null, { name: name.trim() });
    // O script grava o e-mail direto no componente, sem passar por mutação daqui: a pista entra já
    // e só passa a valer quando o e-mail estiver lá.
    await addEmailOwner(ctx, userId, normalized);
    await ctx.db.insert("legacyImports", {
      email: normalized,
      userId,
      source: source ?? "legacy",
      importedAt: Date.now(),
    });
    return { userId, created: true };
  },
});
