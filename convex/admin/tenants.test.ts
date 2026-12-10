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

describe("convex/admin/tenants authorization", () => {
  test("rejects anonymous, MFA-pending, regular user, and other-tenant admin; allows tenant admin and super admin", async () => {
    const { root, client: t } = createAuthTest();

    const superUser = await createVerifiedUser(t, root, "super@mmlo.app");
    const tenantAdmin = await createVerifiedUser(t, root, "admin-a@mmlo.app");
    const otherAdmin = await createVerifiedUser(t, root, "admin-b@mmlo.app");
    const regularUser = await createVerifiedUser(t, root, "user@mmlo.app");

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
      userId: tenantAdmin.userId,
      role: "admin",
    });
    await root.mutation(internal.tenants.addMember, {
      actor: { type: "system" },
      tenantId: tenantB,
      userId: otherAdmin.userId,
      role: "admin",
    });

    // 1. Anonymous rejected
    await expect(t.query(api.admin.tenants.list, {})).rejects.toThrow();
    try {
      await t.query(api.admin.tenants.list, {});
    } catch (e) {
      expect(errorCode(e)).toBe("UNAUTHENTICATED");
    }

    // 2. MFA-pending session rejected
    await root.mutation(internal.authSession.setUserMfaRequired, {
      userId: superUser.userId,
      required: true,
    });
    const pendingSignIn = await t.mutation(api.auth.signInWithEmailPassword, {
      email: "super@mmlo.app",
      password: PASSWORD,
    });
    if (pendingSignIn.status !== "complete") throw new Error("signIn failed");
    const asPendingSuper = t.withIdentity(sessionIdentity(pendingSignIn.tokens));
    try {
      await asPendingSuper.query(api.admin.tenants.list, {});
      throw new Error("should have failed");
    } catch (e) {
      expect(errorCode(e)).toBe("MFA_REQUIRED");
    }

    // Clear MFA requirement for verified superUser session
    await root.mutation(internal.authSession.setUserMfaRequired, {
      userId: superUser.userId,
      required: false,
    });

    // 3. Regular user sees no admin tenants and cannot update or create
    const asRegular = t.withIdentity(regularUser.identity);
    expect(await asRegular.query(api.admin.tenants.list, {})).toEqual([]);
    try {
      await asRegular.mutation(api.admin.tenants.update, {
        tenantId: tenantA,
        name: "Hacked",
      });
      throw new Error("should have failed");
    } catch (e) {
      expect(errorCode(e)).toBe("FORBIDDEN");
    }
    try {
      await asRegular.mutation(api.admin.tenants.create, {
        slug: "hacked",
        name: "Hacked",
      });
      throw new Error("should have failed");
    } catch (e) {
      expect(errorCode(e)).toBe("FORBIDDEN");
    }

    // 4. Admin of tenant B cannot update tenant A or create tenants, and only sees tenant B
    const asOtherAdmin = t.withIdentity(otherAdmin.identity);
    const otherList = await asOtherAdmin.query(api.admin.tenants.list, {});
    expect(otherList.map((x) => x.slug)).toEqual(["tenant-b"]);
    try {
      await asOtherAdmin.mutation(api.admin.tenants.update, {
        tenantId: tenantA,
        name: "Cross-tenant",
      });
      throw new Error("should have failed");
    } catch (e) {
      expect(errorCode(e)).toBe("FORBIDDEN");
    }

    // 5. Admin of tenant A can update tenant A branding & mfaPolicy
    const asTenantAdmin = t.withIdentity(tenantAdmin.identity);
    await asTenantAdmin.mutation(api.admin.tenants.update, {
      tenantId: tenantA,
      name: "Tenant A Updated",
      mfaPolicy: "required",
      branding: {
        displayName: "Marca A",
        primaryColor: "#22d3ee",
      },
    });
    const aList = await asTenantAdmin.query(api.admin.tenants.list, {});
    expect(aList).toHaveLength(1);
    expect(aList[0]?.name).toBe("Tenant A Updated");
    expect(aList[0]?.mfaPolicy).toBe("required");
    expect(aList[0]?.branding?.displayName).toBe("Marca A");

    // 6. Super admin sees all and can create a new tenant
    const asSuper = t.withIdentity(superUser.identity);
    const newId = await asSuper.mutation(api.admin.tenants.create, {
      slug: "tenant-c",
      name: "Tenant C",
      mfaPolicy: "off",
    });
    expect(newId).toBeDefined();
    const all = await asSuper.query(api.admin.tenants.list, {});
    expect(all.map((x) => x.slug).sort()).toEqual(["tenant-a", "tenant-b", "tenant-c"]);
  });
});
