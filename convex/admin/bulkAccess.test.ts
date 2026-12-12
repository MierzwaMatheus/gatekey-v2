// Acesso em lote pela tela de client: só admin do tenant (ou super admin).
import { describe, expect, test } from "vitest";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import {
  createAuthTest,
  extractEmailCode,
  sentEmails,
  sessionIdentity,
} from "../../tests/auth/setup";

const PASSWORD = "correct-horse-battery-staple-42!";
const system = { type: "system" as const };

async function createVerifiedUser(
  t: ReturnType<typeof createAuthTest>["client"],
  root: ReturnType<typeof createAuthTest>["root"],
  email: string,
) {
  const signUp = await t.mutation(api.auth.signUpWithEmailPassword, { email, password: PASSWORD });
  if (!signUp.success) throw new Error(`signUp failed for ${email}`);
  const matching = [...(await sentEmails(root))].reverse().find((e) => e.to.includes(email));
  if (!matching) throw new Error(`no verification email for ${email}`);
  const verified = await t.mutation(api.auth.completeSignUpWithEmailPassword, {
    emailCode: extractEmailCode(matching),
    browserSecret: signUp.browserSecret,
  });
  if (verified.status !== "complete") throw new Error(`verify failed for ${email}`);
  return {
    userId: verified.tokens.userId as Id<"users">,
    identity: sessionIdentity(verified.tokens),
  };
}

async function setup() {
  const { root, client: t } = createAuthTest();
  const admin = await createVerifiedUser(t, root, "admin@mmlo.app");
  const membro = await createVerifiedUser(t, root, "membro@mmlo.app");
  const tenantId = await root.mutation(internal.tenants.create, {
    actor: system,
    slug: "mmlo",
    name: "mmlo",
  });
  await root.mutation(internal.tenants.addMember, {
    actor: system,
    tenantId,
    userId: admin.userId,
    role: "admin",
  });
  await root.mutation(internal.tenants.addMember, {
    actor: system,
    tenantId,
    userId: membro.userId,
    role: "member",
  });
  const clientId = await root.mutation(internal.clients.create, {
    actor: system,
    tenantId,
    name: "Tucano",
    publicId: "tucano",
    type: "public",
    redirectUris: ["https://tucano.mmlo.app/callback"],
  });
  await root.mutation(internal.accessSchema.set, {
    actor: system,
    clientId,
    profiles: [{ key: "usuario", dimensions: [] }],
    scopes: [],
    modifiers: [],
    dimensions: [],
  });
  return { root, t, admin, membro, clientId };
}

describe("admin.bulkAccess", () => {
  test("admin do tenant aplica o lote e vê a lista do app", async () => {
    const { t, admin, membro, clientId } = await setup();
    const asAdmin = t.withIdentity(admin.identity);
    const lines = [{ target: { userId: membro.userId }, grant: { profile: "usuario" } }];
    const preview = await asAdmin.query(api.admin.bulkAccess.previewAdd, { clientId, lines });
    expect(preview[0]!.status).toBe("ok");
    await asAdmin.mutation(api.admin.bulkAccess.applyAdd, { clientId, lines });
    const rows = await asAdmin.query(api.admin.bulkAccess.listAppAccess, { clientId });
    expect(rows).toHaveLength(1);
    const [row] = rows;
    expect(row).toMatchObject({ kind: "user", email: "membro@mmlo.app" });
  });

  test("membro comum é recusado", async () => {
    const { t, membro, clientId } = await setup();
    const asMembro = t.withIdentity(membro.identity);
    await expect(
      asMembro.mutation(api.admin.bulkAccess.applyAdd, {
        clientId,
        lines: [{ target: { userId: membro.userId }, grant: { profile: "usuario" } }],
      }),
    ).rejects.toThrow(/FORBIDDEN/);
    await expect(
      asMembro.query(api.admin.bulkAccess.listAppAccess, { clientId }),
    ).rejects.toThrow();
  });
});

describe("mcpOps do acesso em lote", () => {
  test("aplica com origem mcp e recusa quem não é admin", async () => {
    const { root, admin, membro, clientId } = await setup();
    const lines = [{ target: { userId: membro.userId }, grant: { profile: "usuario" } }];
    await expect(
      root.mutation(internal.mcpOps.accessBulkAdd, {
        actorUserId: membro.userId,
        clientId,
        lines,
      }),
    ).rejects.toThrow(/FORBIDDEN/);
    await root.mutation(internal.mcpOps.accessBulkAdd, {
      actorUserId: admin.userId,
      clientId,
      lines,
    });
    const audit = await root.run((ctx) => ctx.db.query("auditLog").collect());
    const created = audit.find((e) => e.action === "grant.created");
    expect(created?.details).toMatchObject({ source: "bulk", origin: "mcp" });
    const rows = await root.query(internal.mcpOps.accessBulkList, {
      actorUserId: admin.userId,
      clientId,
    });
    const first = rows[0];
    if (first?.kind !== "user") throw new Error("sem linha");
    await root.mutation(internal.mcpOps.accessBulkRevoke, {
      actorUserId: admin.userId,
      clientId,
      items: [{ grantId: first.grantId }],
    });
    expect(
      await root.query(internal.mcpOps.accessBulkPreviewRevoke, {
        actorUserId: admin.userId,
        clientId,
        items: [],
      }),
    ).toEqual({ people: [], errors: [] });
  });
});
