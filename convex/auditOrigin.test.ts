import { describe, expect, test } from "vitest";
import { internal } from "./_generated/api";
import { createAuthTest } from "../tests/auth/setup";
import { registerUser } from "../tests/mfa/setup";

describe("auditOrigin", () => {
  test("grava origin nos detalhes do audit log quando informado", async () => {
    const authTest = createAuthTest();
    const userId = await registerUser(authTest, "origin@mmlo.app");

    const tenantId = await authTest.root.mutation(internal.tenants.create, {
      actor: { type: "user", userId },
      auditOrigin: "mcp",
      slug: "origin-test",
      name: "Origin Test",
    });

    const logs = await authTest.root.query(internal.audit.listByTenant, { tenantId });
    expect(logs).toHaveLength(1);
    expect(logs[0]?.actor).toEqual({ type: "user", userId });
    expect(logs[0]?.details).toMatchObject({ slug: "origin-test", origin: "mcp" });
  });
});
