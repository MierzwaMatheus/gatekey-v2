import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import { internal } from "./_generated/api";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");

const system = { type: "system" as const };

describe("tenants.create", () => {
  test("cria o tenant com padrões de MFA e sessão", async () => {
    const t = convexTest(schema, modules);
    const id = await t.mutation(internal.tenants.create, {
      actor: system,
      slug: "mmlo",
      name: "mmlo",
    });

    const tenant = await t.query(internal.tenants.getBySlug, { slug: "mmlo" });
    expect(tenant?._id).toBe(id);
    expect(tenant?.mfaPolicy).toBe("optional");
    expect(tenant?.sessionDefaults).toEqual({
      accessTokenTtlSec: 300,
      refreshIdleSec: 7 * 24 * 3600,
      refreshMaxSec: 30 * 24 * 3600,
      ssoIdleSec: 7 * 24 * 3600,
      ssoMaxSec: 30 * 24 * 3600,
    });
  });

  test("aceita branding, política de MFA e sessão próprias", async () => {
    const t = convexTest(schema, modules);
    await t.mutation(internal.tenants.create, {
      actor: system,
      slug: "acme",
      name: "Acme",
      mfaPolicy: "required",
      branding: { logoUrl: "https://acme.test/logo.svg", primaryColor: "#B670F8" },
      sessionDefaults: { accessTokenTtlSec: 120 },
    });
    const tenant = await t.query(internal.tenants.getBySlug, { slug: "acme" });
    expect(tenant?.mfaPolicy).toBe("required");
    expect(tenant?.branding?.primaryColor).toBe("#B670F8");
    expect(tenant?.sessionDefaults.accessTokenTtlSec).toBe(120);
    expect(tenant?.sessionDefaults.refreshMaxSec).toBe(30 * 24 * 3600);
  });

  test("recusa slug repetido", async () => {
    const t = convexTest(schema, modules);
    await t.mutation(internal.tenants.create, { actor: system, slug: "mmlo", name: "a" });
    await expect(
      t.mutation(internal.tenants.create, { actor: system, slug: "mmlo", name: "b" }),
    ).rejects.toThrow(/SLUG_TAKEN/);
  });

  test.each(["", "Mmlo", "-mmlo", "mm lo", "mmlo-", "a".repeat(64)])(
    "recusa slug inválido %j",
    async (slug) => {
      const t = convexTest(schema, modules);
      await expect(
        t.mutation(internal.tenants.create, { actor: system, slug, name: "x" }),
      ).rejects.toThrow(/INVALID_SLUG/);
    },
  );

  test("recusa sessão incoerente (idle maior que o máximo)", async () => {
    const t = convexTest(schema, modules);
    await expect(
      t.mutation(internal.tenants.create, {
        actor: system,
        slug: "x1",
        name: "x",
        sessionDefaults: { refreshIdleSec: 40 * 24 * 3600 },
      }),
    ).rejects.toThrow(/INVALID_SESSION_CONFIG/);
  });

  test("registra a criação no audit log", async () => {
    const t = convexTest(schema, modules);
    const id = await t.mutation(internal.tenants.create, {
      actor: system,
      slug: "mmlo",
      name: "mmlo",
    });
    const entries = await t.query(internal.audit.listByTenant, { tenantId: id });
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      action: "tenant.created",
      actor: system,
      tenantId: id,
      target: { type: "tenant", id },
    });
  });
});

describe("tenants.addMember", () => {
  test("adiciona admin e lista os tenants do usuário", async () => {
    const t = convexTest(schema, modules);
    const tenantId = await t.mutation(internal.tenants.create, {
      actor: system,
      slug: "mmlo",
      name: "mmlo",
    });
    const userId = await t.run((ctx) => ctx.db.insert("users", { createdAt: Date.now() }));
    await t.mutation(internal.tenants.addMember, {
      actor: system,
      tenantId,
      userId,
      role: "admin",
    });
    const membership = await t.query(internal.tenants.getMembership, { tenantId, userId });
    expect(membership?.role).toBe("admin");
    await expect(
      t.mutation(internal.tenants.addMember, { actor: system, tenantId, userId, role: "member" }),
    ).rejects.toThrow(/ALREADY_MEMBER/);
  });
});

describe("super admin", () => {
  test("marca e consulta super admin", async () => {
    const t = convexTest(schema, modules);
    const userId = await t.run((ctx) => ctx.db.insert("users", { createdAt: Date.now() }));
    expect(await t.query(internal.tenants.isSuperAdmin, { userId })).toBe(false);
    await t.mutation(internal.tenants.addSuperAdmin, { actor: system, userId });
    expect(await t.query(internal.tenants.isSuperAdmin, { userId })).toBe(true);
    // idempotente
    await t.mutation(internal.tenants.addSuperAdmin, { actor: system, userId });
    const rows = await t.run((ctx) => ctx.db.query("superAdmins").collect());
    expect(rows).toHaveLength(1);
  });
});
