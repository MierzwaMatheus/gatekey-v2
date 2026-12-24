// Convite aberto achado pelo e-mail, por índice: o número de convites do tenant não importa.
import { expect, test } from "vitest";
import { internal } from "./_generated/api";
import { createAuthTest } from "../tests/auth/setup";

const system = { type: "system" as const };

test("não duplica convite de quem está depois dos 1.000 primeiros; outro tenant não conta", async () => {
  const { root } = createAuthTest();
  const tenant = async (slug: string) =>
    await root.mutation(internal.tenants.create, { actor: system, slug, name: slug });
  const tenantId = await tenant("loja");
  const other = await tenant("outra");
  await root.run(async (ctx) => {
    for (let i = 0; i < 1001; i++) {
      await ctx.db.insert("tenantInvites", {
        tenantId,
        email: `p${i}@exemplo.com`,
        tokenHash: `h${i}`,
        status: "pending",
        expiresAt: Date.now() + 1e9,
      });
    }
  });
  const create = (id: typeof tenantId, email: string, tokenHash: string) =>
    root.mutation(internal.tenantInvites.create, { actor: system, tenantId: id, email, tokenHash });
  await expect(create(tenantId, "P1000@exemplo.com", "x")).rejects.toThrow(/DUPLICATE_INVITE/);
  await create(other, "p1000@exemplo.com", "y");
});
