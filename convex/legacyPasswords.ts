// Senhas trazidas de um login que usava bcrypt (Supabase). O componente de senha do Convex Auth só
// confere argon2id e scrypt, então o bcrypt fica em `legacyPasswords` até o primeiro login certo,
// quando a senha é regravada em argon2id. As duas funções abaixo entram no lugar das do componente
// em `auth.ts`; quem não tem senha importada passa direto para ele.
import { compareSync } from "bcryptjs";
import { makeFunctionReference } from "convex/server";
import { v } from "convex/values";
import { components } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { internalMutation, type MutationCtx } from "./_generated/server";

type PasswordComponent = typeof components.authPassword;

const BCRYPT = /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/;
/** Mínimo do componente; o mínimo de senha nova (10) é de quem chama. */
const COMPONENT_MIN_LENGTH = 8;

function findLegacy(ctx: MutationCtx, userId: string) {
  return ctx.db
    .query("legacyPasswords")
    .withIndex("by_userId", (q) => q.eq("userId", userId as Id<"users">))
    .unique();
}

export const verifyPassword = internalMutation({
  args: { userId: v.string(), password: v.string() },
  handler: async (ctx, { userId, password }) => {
    // Sempre passa pelo componente: é ele que conta as tentativas.
    const result = await ctx.runMutation(components.authPassword.public.verifyPassword, {
      userId,
      password,
    });
    if (result.success || result.userError.error === "RATE_LIMITED") return result;

    const legacy = await findLegacy(ctx, userId);
    if (!legacy) return result;
    if (password.length > 100 || !compareSync(password, legacy.hash)) {
      return { success: false as const, userError: { error: "INVALID_CREDENTIALS" as const } };
    }

    const upgraded = await ctx.runMutation(
      components.authPassword.public._internal_dangerous_setPassword,
      { userId, password, minimumLength: COMPONENT_MIN_LENGTH },
    );
    // Curta ou comum demais para o GateKey: continua no bcrypt até a pessoa trocar.
    if (upgraded.success) await ctx.db.delete("legacyPasswords", legacy._id);
    return { success: true as const };
  },
});

export const setPassword = internalMutation({
  args: { userId: v.string(), password: v.string(), minimumLength: v.number() },
  handler: async (ctx, args) => {
    const result = await ctx.runMutation(
      components.authPassword.public._internal_dangerous_setPassword,
      args,
    );
    if (result.success) {
      const legacy = await findLegacy(ctx, args.userId);
      if (legacy) await ctx.db.delete("legacyPasswords", legacy._id);
    }
    return result;
  },
});

/** Guarda o hash bcrypt de uma conta criada por `migrations:createLegacyUser`. */
export const importBcrypt = internalMutation({
  args: { userId: v.id("users"), hash: v.string() },
  returns: v.null(),
  handler: async (ctx, { userId, hash }) => {
    if (!BCRYPT.test(hash)) throw new Error("Hash não está no formato bcrypt.");
    const imported = await ctx.db
      .query("legacyImports")
      .filter((q) => q.eq(q.field("userId"), userId))
      .first();
    if (!imported) throw new Error("Conta não veio de importação: a senha dela não muda.");

    // O componente exige uma senha para conferir (e contar tentativas): entra uma aleatória.
    await ctx.runMutation(components.authPassword.public._internal_dangerous_setPassword, {
      userId,
      password: `${crypto.randomUUID()}-${crypto.randomUUID()}`,
      minimumLength: COMPONENT_MIN_LENGTH,
    });
    const legacy = await findLegacy(ctx, userId);
    if (legacy) await ctx.db.delete("legacyPasswords", legacy._id);
    await ctx.db.insert("legacyPasswords", { userId, hash });
    return null;
  },
});

// Referências por nome: `internal.legacyPasswords` em `auth.ts` faria um ciclo de tipos.
const publicWithLegacy = {
  verifyPassword: makeFunctionReference<"mutation">("legacyPasswords:verifyPassword"),
  _internal_dangerous_setPassword: makeFunctionReference<"mutation">("legacyPasswords:setPassword"),
} as unknown as PasswordComponent["public"];

/** O componente de senha com as duas funções trocadas; o resto (o endereço dele) é o original. */
export const passwordComponentWithLegacy: PasswordComponent = new Proxy(components.authPassword, {
  get: (target, key) =>
    key === "public" ? publicWithLegacy : (Reflect.get(target, key) as unknown),
});
