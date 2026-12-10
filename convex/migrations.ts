// Importação de contas de apps que tinham login próprio. A senha antiga entra depois, pelo
// script `scripts/migrate-legacy-auth` (o hash vai direto para o componente de senha).
import { v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import { internalMutation } from "./_generated/server";
import { normalizeEmail } from "./lib/emails";
import { getNormalizedVerifiedEmails } from "./lib/userEmails";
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
    // `lookupEmail` do componente exige IP de cliente; a importação roda pela CLI. Com
    // poucas contas, percorrer os usuários é barato e não depende disso.
    for (const user of await ctx.db.query("users").take(5000)) {
      if ((await getNormalizedVerifiedEmails(ctx, user._id)).includes(normalized)) {
        return { userId: user._id, created: false };
      }
    }

    const previous = await ctx.db
      .query("legacyImports")
      .withIndex("by_email", (q) => q.eq("email", normalized))
      .unique();
    if (previous) return { userId: previous.userId, created: true };

    const userId = await ctx.db.insert("users", { createdAt: Date.now() });
    if (name?.trim()) await updatePrefs(ctx, userId, null, { name: name.trim() });
    await ctx.db.insert("legacyImports", {
      email: normalized,
      userId,
      source: source ?? "legacy",
      importedAt: Date.now(),
    });
    return { userId, created: true };
  },
});
