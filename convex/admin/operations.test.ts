import { ConvexError } from "convex/values";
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

async function createVerifiedUser(
  t: ReturnType<typeof createAuthTest>["client"],
  root: ReturnType<typeof createAuthTest>["root"],
  email: string,
) {
  const signUp = await t.mutation(api.auth.signUpWithEmailPassword, {
    email,
    password: PASSWORD,
  });
  if (!signUp.success) throw new Error(`signUp failed for ${email}`);
  const emails = await sentEmails(root);
  const matching = [...emails].reverse().find((e) => e.to.includes(email));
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

function errorCode(err: unknown): string | undefined {
  if (err instanceof ConvexError) {
    return (err.data as { code?: string })?.code;
  }
  return undefined;
}

describe("convex/admin endpoints (entities, schema, grants, invites, access, audit, keys)", () => {
  test("enforces tenant-admin / super-admin authorization and delegates to internal modules", async () => {
    const { root, client: t } = createAuthTest();

    const superUser = await createVerifiedUser(t, root, "super@mmlo.app");
    const adminA = await createVerifiedUser(t, root, "admin-a@mmlo.app");
    const adminB = await createVerifiedUser(t, root, "admin-b@mmlo.app");
    const member = await createVerifiedUser(t, root, "member@mmlo.app");

    await root.mutation(internal.tenants.addSuperAdmin, {
      actor: { type: "system" },
      userId: superUser.userId,
    });

    const tenantA = await root.mutation(internal.tenants.create, {
      actor: { type: "system" },
      slug: "tenant-a",
      name: "Tenant A",
    });
    const tenantB = await root.mutation(internal.tenants.create, {
      actor: { type: "system" },
      slug: "tenant-b",
      name: "Tenant B",
    });

    await root.mutation(internal.tenants.addMember, {
      actor: { type: "system" },
      tenantId: tenantA,
      userId: adminA.userId,
      role: "admin",
    });
    await root.mutation(internal.tenants.addMember, {
      actor: { type: "system" },
      tenantId: tenantB,
      userId: adminB.userId,
      role: "admin",
    });

    const asAdminA = t.withIdentity(adminA.identity);
    const asAdminB = t.withIdentity(adminB.identity);
    const asMember = t.withIdentity(member.identity);
    const asSuper = t.withIdentity(superUser.identity);

    // Create client in tenant A
    const createdClient = await asAdminA.action(api.admin.clients.create, {
      tenantId: tenantA,
      name: "Portal",
      publicId: "portal",
      type: "public",
      redirectUris: ["https://portal.mmlo.app/cb"],
      signupMode: "open",
    });

    // Entities & entityTypes: admin B & regular user rejected; admin A allowed
    try {
      await asAdminB.mutation(api.admin.entities.createType, {
        tenantId: tenantA,
        key: "loja",
        name: "Loja",
      });
      throw new Error("should fail");
    } catch (e) {
      expect(errorCode(e)).toBe("FORBIDDEN");
    }

    await asAdminA.mutation(api.admin.entities.createType, {
      tenantId: tenantA,
      key: "loja",
      name: "Loja",
    });
    const types = await asAdminA.query(api.admin.entities.listTypes, { tenantId: tenantA });
    expect(types.map((x) => x.key)).toEqual(["loja"]);

    const lojaId = await asAdminA.mutation(api.admin.entities.create, {
      tenantId: tenantA,
      type: "loja",
      name: "Loja Centro",
      externalId: "loja-1",
    });
    const entities = await asAdminA.query(api.admin.entities.listByType, {
      tenantId: tenantA,
      type: "loja",
    });
    expect(entities.map((e) => e.name)).toEqual(["Loja Centro"]);

    // AccessSchema
    await asAdminA.mutation(api.admin.accessSchema.set, {
      clientId: createdClient.id,
      profiles: [
        { key: "admin", name: "Admin", dimensions: [] },
        { key: "operador", name: "Operador", dimensions: ["loja"] },
      ],
      scopes: [{ key: "read" }, { key: "write" }],
      modifiers: [{ key: "export" }],
      dimensions: [{ key: "loja", name: "Loja", entityType: "loja" }],
    });
    const schema = await asAdminA.query(api.admin.accessSchema.get, {
      clientId: createdClient.id,
    });
    expect(schema?.version).toBe(1);

    // Grants: grant & revoke
    const grantId = await asAdminA.mutation(api.admin.grants.grant, {
      clientId: createdClient.id,
      userId: member.userId,
      profile: "operador",
      scopes: ["read"],
      dimensions: [{ dimension: "loja", entityId: lojaId }],
    });
    const usersPage = await asAdminA.query(api.admin.grants.listUsersByClient, {
      clientId: createdClient.id,
      paginationOpts: { numItems: 20, cursor: null },
    });
    expect(usersPage.page).toHaveLength(1);
    expect(usersPage.page[0]?.email).toBe("member@mmlo.app");
    expect(usersPage.page[0]?.grants).toHaveLength(1);

    await asAdminA.mutation(api.admin.grants.revoke, { grantId });
    const afterRevoke = await asAdminA.query(api.admin.grants.listUsersByClient, {
      clientId: createdClient.id,
      paginationOpts: { numItems: 20, cursor: null },
    });
    expect(afterRevoke.page).toHaveLength(0);

    // Invites: send, listPending, revoke
    const inviteRes = await asAdminA.action(api.admin.invites.send, {
      clientId: createdClient.id,
      email: "convidado@mmlo.app",
      profile: "admin",
    });
    expect(inviteRes.token.length).toBeGreaterThan(10);
    const pendingInvites = await asAdminA.query(api.admin.invites.listPendingByClient, {
      clientId: createdClient.id,
      paginationOpts: { numItems: 20, cursor: null },
    });
    expect(pendingInvites.page).toHaveLength(1);
    await asAdminA.mutation(api.admin.invites.revoke, { inviteId: inviteRes.inviteId });
    const afterInviteRevoke = await asAdminA.query(api.admin.invites.listPendingByClient, {
      clientId: createdClient.id,
      paginationOpts: { numItems: 20, cursor: null },
    });
    expect(afterInviteRevoke.page).toHaveLength(0);

    // Pending access: simulate pending request via internal resolveAccess, then approve / reject
    const requester = await createVerifiedUser(t, root, "requester@mmlo.app");
    const reqRes = await root.mutation(internal.access.resolveAccess, {
      userId: requester.userId,
      clientId: createdClient.id,
    });
    expect(reqRes.status).toBe("pending");
    const pendingAccess = await asAdminA.query(api.admin.access.listPendingByClient, {
      clientId: createdClient.id,
      paginationOpts: { numItems: 20, cursor: null },
    });
    expect(pendingAccess.page).toHaveLength(1);
    await asAdminA.mutation(api.admin.access.approve, {
      accessId: pendingAccess.page[0]!._id,
      profile: "admin",
    });
    const afterApprove = await asAdminA.query(api.admin.access.listPendingByClient, {
      clientId: createdClient.id,
      paginationOpts: { numItems: 20, cursor: null },
    });
    expect(afterApprove.page).toHaveLength(0);

    // Audit log search
    const auditPage = await asAdminA.query(api.admin.audit.search, {
      tenantId: tenantA,
      paginationOpts: { numItems: 20, cursor: null },
      action: "grant.created",
    });
    expect(auditPage.page.length).toBeGreaterThanOrEqual(2);

    // Signing keys: tenant admin & regular user rejected, super admin allowed
    try {
      await asAdminA.query(api.admin.keys.list, {});
      throw new Error("should fail");
    } catch (e) {
      expect(errorCode(e)).toBe("FORBIDDEN");
    }
    try {
      await asMember.query(api.admin.keys.list, {});
      throw new Error("should fail");
    } catch (e) {
      expect(errorCode(e)).toBe("FORBIDDEN");
    }
    const keys = await asSuper.query(api.admin.keys.list, {});
    expect(Array.isArray(keys)).toBe(true);
  });
});
