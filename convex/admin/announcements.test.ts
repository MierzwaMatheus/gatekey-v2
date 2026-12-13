import { describe, expect, test } from "vitest";
import { api, internal } from "../_generated/api";
import { createOidcTest, createTenantAndClient, createVerifiedUser } from "../../tests/oidc/setup";

const SYSTEM = { type: "system" as const };
const DAY = 24 * 60 * 60 * 1000;

async function env() {
  const harness = createOidcTest();
  const app = await createTenantAndClient(harness, { slug: "mmlo", name: "App A" });
  const other = await createTenantAndClient(harness, { slug: "outro", name: "Outro" });
  const admin = await createVerifiedUser(harness, "admin@mmlo.app");
  const outsider = await createVerifiedUser(harness, "fora@mmlo.app");
  await harness.root.mutation(internal.tenants.addMember, {
    actor: SYSTEM,
    tenantId: app.tenantId,
    userId: admin.userId,
    role: "admin",
  });
  await harness.root.mutation(internal.tenants.addMember, {
    actor: SYSTEM,
    tenantId: other.tenantId,
    userId: outsider.userId,
    role: "admin",
  });
  // um usuário com grant no app para ser público
  await harness.root.mutation(internal.grants.grant, {
    actor: SYSTEM,
    clientId: app.clientDocId,
    userId: outsider.userId,
    profile: "member",
    permissions: [],
  });
  const fields = () => ({
    title: "Nova tela",
    description: "Filtro por loja.",
    imageStorageIds: [],
    audience: { kind: "all" as const },
    expiresAt: Date.now() + 7 * DAY,
  });
  return { harness, app, admin, outsider, fields };
}

describe("admin.announcements", () => {
  test("anônimo e admin de outro tenant são recusados", async () => {
    const { harness, app, outsider, fields } = await env();
    await expect(
      harness.client.mutation(api.admin.announcements.create, {
        clientId: app.clientDocId,
        ...fields(),
      }),
    ).rejects.toThrow(/UNAUTHENTICATED/);
    await expect(
      outsider.asUser.mutation(api.admin.announcements.create, {
        clientId: app.clientDocId,
        ...fields(),
      }),
    ).rejects.toThrow(/FORBIDDEN/);
    await expect(
      outsider.asUser.query(api.admin.announcements.listByClient, { clientId: app.clientDocId }),
    ).rejects.toThrow(/FORBIDDEN/);
  });

  test("admin do tenant cria, lista, edita e remove; audit com ator usuário", async () => {
    const { harness, app, admin, fields } = await env();
    const { announcementId, recipientCount } = await admin.asUser.mutation(
      api.admin.announcements.create,
      { clientId: app.clientDocId, ...fields() },
    );
    expect(recipientCount).toBe(1);
    await admin.asUser.mutation(api.admin.announcements.update, {
      announcementId,
      ...fields(),
      title: "Nova tela v2",
    });
    const list = await admin.asUser.query(api.admin.announcements.listByClient, {
      clientId: app.clientDocId,
    });
    expect(list.map((a) => a.title)).toEqual(["Nova tela v2"]);
    const url = await admin.asUser.mutation(api.admin.announcements.generateImageUploadUrl, {
      clientId: app.clientDocId,
    });
    expect(url).toMatch(/^https?:\/\//);
    await admin.asUser.mutation(api.admin.announcements.remove, { announcementId });
    expect(
      await admin.asUser.query(api.admin.announcements.listByClient, { clientId: app.clientDocId }),
    ).toEqual([]);
    const audit = await harness.root.run(async (ctx) => await ctx.db.query("auditLog").collect());
    const created = audit.find((a) => a.action === "announcement.created");
    expect(created?.actor).toEqual({ type: "user", userId: admin.userId });
  });
});

describe("admin.notifications", () => {
  test("admin do tenant envia e lista; outro tenant é recusado", async () => {
    const { app, admin, outsider } = await env();
    const msg = { title: "Manutenção", body: "22h", audience: { kind: "all" as const } };
    await expect(
      outsider.asUser.mutation(api.admin.notifications.send, { clientId: app.clientDocId, ...msg }),
    ).rejects.toThrow(/FORBIDDEN/);
    const res = await admin.asUser.mutation(api.admin.notifications.send, {
      clientId: app.clientDocId,
      ...msg,
    });
    expect(res.recipientCount).toBe(1);
    const list = await admin.asUser.query(api.admin.notifications.listByClient, {
      clientId: app.clientDocId,
    });
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ title: "Manutenção", createdBy: { type: "user" } });
  });
});
