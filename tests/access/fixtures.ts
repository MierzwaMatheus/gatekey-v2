// Cenário comum aos testes de acesso (convites, signupMode, consultas).
// Contas com e-mail são criadas pelo fluxo real do Convex Auth (cadastro + verificação),
// porque o e-mail só existe no componente depois de verificado.
import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { createAuthTest, extractEmailCode, sentEmails } from "../auth/setup";

const PASSWORD = "correct-horse-battery-staple-42!";

export const system = { type: "system" as const };

export const accessSchemaFixture = {
  profiles: [
    { key: "admin", dimensions: [] },
    { key: "leitor", dimensions: [] },
    { key: "gerente", dimensions: ["regional"] },
    { key: "vendedor", dimensions: ["regional", "loja"] },
  ],
  permissions: [
    { key: "pedidos:read" },
    { key: "pedidos:write" },
    { key: "somente_leitura" },
  ],
  dimensions: [
    { key: "regional", entityType: "regional" },
    { key: "loja", entityType: "loja", dependsOn: "regional" },
  ],
};

export async function setupAccess(
  opts: {
    signupMode?: "invite" | "open";
    defaultProfile?: string;
    withSchema?: boolean;
  } = {},
) {
  const { root, client: t } = createAuthTest();
  const tenantId = await t.mutation(internal.tenants.create, {
    actor: system,
    slug: "mmlo",
    name: "mmlo",
  });
  for (const key of ["regional", "loja"]) {
    await t.mutation(internal.entities.createType, { actor: system, tenantId, key, name: key });
  }
  const entity = (type: string, name: string, parentId?: Id<"entities">) =>
    t.mutation(internal.entities.create, { actor: system, tenantId, type, name, parentId });
  const sul = await entity("regional", "Sul");
  const norte = await entity("regional", "Norte");
  const lojaSul = await entity("loja", "Loja Sul", sul);

  const clientId = await t.mutation(internal.clients.create, {
    actor: system,
    tenantId,
    name: "Vendas",
    type: "public",
    redirectUris: ["https://vendas.test/cb"],
    signupMode: opts.signupMode,
    defaultProfile: opts.defaultProfile,
  });
  if (opts.withSchema !== false) {
    await t.mutation(internal.accessSchema.set, {
      actor: system,
      clientId,
      ...accessSchemaFixture,
    });
  }
  /** Conta com o e-mail verificado; sem e-mail, só a linha em `users`. */
  const newUser = async (email?: string): Promise<Id<"users">> => {
    if (email === undefined) {
      return await t.run((ctx) => ctx.db.insert("users", { createdAt: Date.now() }));
    }
    const signUp = await t.mutation(api.auth.signUpWithEmailPassword, {
      email,
      password: PASSWORD,
    });
    if (!signUp.success) throw new Error(`cadastro falhou: ${email}`);
    const mails = (await sentEmails(root)).filter((m) => m.to.includes(email));
    const done = await t.mutation(api.auth.completeSignUpWithEmailPassword, {
      emailCode: extractEmailCode(mails[mails.length - 1]!),
      browserSecret: signUp.browserSecret,
    });
    if (done.status !== "complete") throw new Error(`verificação falhou: ${email}`);
    return done.tokens.userId as Id<"users">;
  };
  const gerenteDe = (entityId: Id<"entities">) => ({
    profile: "gerente",
    dimensions: [{ dimension: "regional", entityId }],
  });
  return { t, tenantId, clientId, sul, norte, lojaSul, newUser, gerenteDe };
}
