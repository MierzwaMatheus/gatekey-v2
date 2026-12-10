import { describe, expect, test } from "vitest";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { setupAccess, system } from "../tests/access/fixtures";

const page = { numItems: 50, cursor: null };

async function setName(
  s: Awaited<ReturnType<typeof setupAccess>>,
  userId: Id<"users">,
  name: string,
) {
  await s.t.run((ctx) => ctx.db.insert("userPrefs", { userId, name, updatedAt: Date.now() }));
}

describe("audit.searchLabeled", () => {
  test("resolve nome e e-mail do ator e do alvo, client e tenant", async () => {
    const s = await setupAccess();
    const ana = await s.newUser("ana@x.com");
    const bruno = await s.newUser("bruno@x.com");
    await setName(s, ana, "Ana Ribeiro");
    await s.t.mutation(internal.suspension.suspend, {
      actor: { type: "user", userId: ana },
      userId: bruno,
      clientId: s.clientId,
      reason: "teste",
    });
    const res = await s.t.query(internal.audit.searchLabeled, {
      tenantId: s.tenantId,
      paginationOpts: page,
      action: "user.suspended",
    });
    expect(res.page).toHaveLength(1);
    const e = res.page[0]!;
    expect(e.labels.actor).toMatchObject({
      kind: "user",
      label: "Ana Ribeiro",
      email: "ana@x.com",
    });
    expect(e.labels.target).toMatchObject({ type: "user", label: "bruno@x.com" });
    expect(e.labels.client).toMatchObject({ name: "Vendas" });
    expect(e.labels.client?.publicId).toBeTruthy();
    expect(e.labels.tenant).toMatchObject({ name: "mmlo", slug: "mmlo" });
  });

  test("sistema, client e conta removida", async () => {
    const s = await setupAccess();
    const ghost = await s.newUser();
    await s.t.run(async (ctx) => {
      await ctx.db.insert("auditLog", {
        actor: { type: "system" },
        action: "x.y",
        target: { type: "user", id: ghost },
        tenantId: s.tenantId,
        at: 1,
      });
      await ctx.db.insert("auditLog", {
        actor: { type: "client", clientId: s.clientId },
        action: "x.z",
        target: { type: "user", id: ghost },
        tenantId: s.tenantId,
        at: 2,
      });
      await ctx.db.delete(ghost);
    });
    const res = await s.t.query(internal.audit.searchLabeled, {
      tenantId: s.tenantId,
      paginationOpts: page,
    });
    const byAction = Object.fromEntries(res.page.map((e) => [e.action, e]));
    expect(byAction["x.y"]!.labels.actor).toMatchObject({ kind: "system", label: "Sistema" });
    expect(byAction["x.y"]!.labels.target?.label).toBe("Conta removida");
    expect(byAction["x.z"]!.labels.actor).toMatchObject({ kind: "client", label: "Vendas" });
  });

  test("grant traz a pessoa (details.userId) e o perfil", async () => {
    const s = await setupAccess();
    const carla = await s.newUser("carla@x.com");
    await s.t.mutation(internal.grants.grant, {
      actor: system,
      clientId: s.clientId,
      userId: carla,
      profile: "leitor",
    });
    const res = await s.t.query(internal.audit.searchLabeled, {
      tenantId: s.tenantId,
      paginationOpts: page,
      action: "grant.created",
    });
    const e = res.page[0]!;
    expect(e.labels.subject).toMatchObject({ label: "carla@x.com" });
    expect(e.labels.profile).toBe("leitor");
  });
});
