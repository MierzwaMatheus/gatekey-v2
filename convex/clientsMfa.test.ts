import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import { internal } from "./_generated/api";
import schema from "./schema";
import { isAppMfaActive } from "./lib/appMfa";

const modules = import.meta.glob("./**/*.ts");
const system = { type: "system" as const };
const spa = {
  name: "Financeiro",
  type: "public" as const,
  redirectUris: ["https://fin.mmlo.app/callback"],
};

async function setup(mfaPolicy: "off" | "optional" | "required" = "optional") {
  const t = convexTest(schema, modules);
  const tenantId = await t.mutation(internal.tenants.create, {
    actor: system,
    slug: "mmlo",
    name: "mmlo",
    mfaPolicy,
  });
  return { t, tenantId };
}

describe("chave de MFA obrigatório por client (#30)", () => {
  test("nasce desligada e liga pelo update, com registro no audit", async () => {
    const { t, tenantId } = await setup();
    const id = await t.mutation(internal.clients.create, { actor: system, tenantId, ...spa });
    const load = () => t.run(async (ctx) => (await ctx.db.get("clients", id))!);
    const tenant = await t.run(async (ctx) => (await ctx.db.get("tenants", tenantId))!);
    expect(isAppMfaActive(await load(), tenant)).toBe(false);

    await t.mutation(internal.clients.update, { actor: system, clientId: id, requireMfa: true });
    expect(isAppMfaActive(await load(), tenant)).toBe(true);

    const updated = await t.run(async (ctx) =>
      (await ctx.db.query("auditLog").collect()).filter((e) => e.action === "client.updated"),
    );
    expect(updated.at(-1)?.details).toMatchObject({ requireMfa: true });
  });

  test("create aceita a chave", async () => {
    const { t, tenantId } = await setup();
    const id = await t.mutation(internal.clients.create, {
      actor: system,
      tenantId,
      ...spa,
      requireMfa: true,
    });
    const client = await t.run(async (ctx) => (await ctx.db.get("clients", id))!);
    expect(client.requireMfa).toBe(true);
  });

  test("tenant fora do opcional: a chave fica salva, mas sem efeito", async () => {
    const { t, tenantId } = await setup("off");
    const id = await t.mutation(internal.clients.create, { actor: system, tenantId, ...spa });
    await t.mutation(internal.clients.update, { actor: system, clientId: id, requireMfa: true });
    const [client, tenant] = await t.run(
      async (ctx) =>
        [(await ctx.db.get("clients", id))!, (await ctx.db.get("tenants", tenantId))!] as const,
    );
    expect(client.requireMfa).toBe(true);
    expect(isAppMfaActive(client, tenant)).toBe(false);
  });

  test("MCP: clients_update liga a chave", async () => {
    const { t, tenantId } = await setup();
    const id = await t.mutation(internal.clients.create, { actor: system, tenantId, ...spa });
    const userId = await t.run(async (ctx) => {
      const uid = await ctx.db.insert("users", { createdAt: Date.now() });
      await ctx.db.insert("superAdmins", { userId: uid });
      return uid;
    });
    await t.mutation(internal.mcpOps.clientsUpdate, { userId, clientId: id, requireMfa: true });
    const client = await t.run(async (ctx) => (await ctx.db.get("clients", id))!);
    expect(client.requireMfa).toBe(true);
  });
});
