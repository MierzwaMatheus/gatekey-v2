import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import { internal } from "./_generated/api";
import schema from "./schema";
import { isGoogleAllowed } from "./lib/googleLogin";

const modules = import.meta.glob("./**/*.ts");
const system = { type: "system" as const };
const spa = {
  name: "Tucano",
  type: "public" as const,
  redirectUris: ["https://tucano.mmlo.com.br/callback"],
};

async function setup(mfaPolicy: "off" | "optional" | "required" = "optional") {
  const t = convexTest(schema, modules);
  const tenantId = await t.mutation(internal.tenants.create, {
    actor: system,
    slug: "mmlo",
    name: "mmlo",
  });
  await t.run((ctx) => ctx.db.patch("tenants", tenantId, { mfaPolicy }));
  const id = await t.mutation(internal.clients.create, { actor: system, tenantId, ...spa });
  const load = () =>
    t.run(async (ctx) => {
      const client = (await ctx.db.get("clients", id))!;
      const tenant = (await ctx.db.get("tenants", tenantId))!;
      return { client, tenant };
    });
  return { t, tenantId, id, load };
}

describe("chave de login com Google por client (#28)", () => {
  test("nasce desligada", async () => {
    const { load } = await setup();
    const { client, tenant } = await load();
    expect(isGoogleAllowed(client, tenant)).toBe(false);
  });

  test("liga quando o tenant não exige MFA", async () => {
    const { t, id, load } = await setup("optional");
    await t.mutation(internal.clients.update, {
      actor: system,
      clientId: id,
      allowGoogleLogin: true,
    });
    const { client, tenant } = await load();
    expect(isGoogleAllowed(client, tenant)).toBe(true);
  });

  test("recusa ligar com MFA obrigatório no tenant", async () => {
    const { t, id } = await setup("required");
    await expect(
      t.mutation(internal.clients.update, { actor: system, clientId: id, allowGoogleLogin: true }),
    ).rejects.toThrow(/GOOGLE_BLOCKED_BY_TENANT_MFA/);
  });

  test("tenant passa a exigir MFA depois: a chave deixa de valer", async () => {
    const { t, tenantId, id, load } = await setup("optional");
    await t.mutation(internal.clients.update, {
      actor: system,
      clientId: id,
      allowGoogleLogin: true,
    });
    await t.run((ctx) => ctx.db.patch("tenants", tenantId, { mfaPolicy: "required" }));
    const { client, tenant } = await load();
    expect(isGoogleAllowed(client, tenant)).toBe(false);
  });

  test("desligar é sempre permitido", async () => {
    const { t, id } = await setup("required");
    await t.mutation(internal.clients.update, {
      actor: system,
      clientId: id,
      allowGoogleLogin: false,
    });
  });
});
