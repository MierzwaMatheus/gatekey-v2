// Cenário comum aos testes de acesso (convites, signupMode, consultas).
// Dois pontos no nome: fica fora do bundle do Convex.
import { convexTest } from "convex-test";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";
import { modules } from "./test.setup";

export const system = { type: "system" as const };

export const accessSchemaFixture = {
  profiles: [
    { key: "admin", dimensions: [] },
    { key: "leitor", dimensions: [] },
    { key: "gerente", dimensions: ["regional"] },
    { key: "vendedor", dimensions: ["regional", "loja"] },
  ],
  scopes: [{ key: "pedidos:read" }, { key: "pedidos:write" }],
  modifiers: [{ key: "somente_leitura" }],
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
  const t = convexTest(schema, modules);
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
  const newUser = (email?: string) => t.run((ctx) => ctx.db.insert("users", { email }));
  const gerenteDe = (entityId: Id<"entities">) => ({
    profile: "gerente",
    dimensions: [{ dimension: "regional", entityId }],
  });
  return { t, tenantId, clientId, sul, norte, lojaSul, newUser, gerenteDe };
}
