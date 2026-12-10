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

describe("convex/admin/clients", () => {
  test("autoriza apenas admin do tenant ou super admin, retorna secret uma única vez e omite secretHash da listagem", async () => {
    const { root, client: t } = createAuthTest();

    const admin = await createVerifiedUser(t, root, "admin@mmlo.app");
    const otherAdmin = await createVerifiedUser(t, root, "other@mmlo.app");
    const regular = await createVerifiedUser(t, root, "user@mmlo.app");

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
      userId: admin.userId,
      role: "admin",
    });
    await root.mutation(internal.tenants.addMember, {
      actor: { type: "system" },
      tenantId: tenantB,
      userId: otherAdmin.userId,
      role: "admin",
    });

    // Anônimo e usuário comum recusados
    await expect(t.query(api.admin.clients.listByTenant, { tenantId: tenantA })).rejects.toThrow();
    const asRegular = t.withIdentity(regular.identity);
    try {
      await asRegular.query(api.admin.clients.listByTenant, { tenantId: tenantA });
      throw new Error("should fail");
    } catch (e) {
      expect(errorCode(e)).toBe("FORBIDDEN");
    }

    // Admin de outro tenant recusado
    const asOther = t.withIdentity(otherAdmin.identity);
    try {
      await asOther.action(api.admin.clients.create, {
        tenantId: tenantA,
        name: "Cross",
        publicId: "cross",
        type: "public",
        redirectUris: ["https://app.example.com/cb"],
      });
      throw new Error("should fail");
    } catch (e) {
      expect(errorCode(e)).toBe("FORBIDDEN");
    }

    // Admin do tenant cria client confidencial e recebe secret uma única vez
    const asAdmin = t.withIdentity(admin.identity);
    const created = await asAdmin.action(api.admin.clients.create, {
      tenantId: tenantA,
      name: "Backend App",
      publicId: "backend-app",
      type: "confidential",
      redirectUris: ["https://api.mmlo.app/callback"],
      signupMode: "invite",
      userPrefsMode: "shared",
      session: { accessTokenTtlSec: 600 },
    });
    expect(created.clientId).toBe("backend-app");
    expect(typeof created.secret).toBe("string");
    expect(created.secret!.length).toBeGreaterThan(20);

    // Listagem não expõe secretHash
    const listed = await asAdmin.query(api.admin.clients.listByTenant, { tenantId: tenantA });
    expect(listed).toHaveLength(1);
    expect(listed[0]?.name).toBe("Backend App");
    expect("secretHash" in listed[0]!).toBe(false);

    // Atualização funciona para o admin do tenant
    await asAdmin.mutation(api.admin.clients.update, {
      clientId: created.id,
      name: "Backend App v2",
      disabled: true,
    });
    const updatedList = await asAdmin.query(api.admin.clients.listByTenant, { tenantId: tenantA });
    expect(updatedList[0]?.name).toBe("Backend App v2");
    expect(updatedList[0]?.disabled).toBe(true);
  });
});
