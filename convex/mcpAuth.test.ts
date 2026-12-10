import { describe, expect, test } from "vitest";
import { internal } from "./_generated/api";
import { createAuthTest } from "../tests/auth/setup";
import { registerUser, signIn, SYSTEM } from "../tests/mfa/setup";

describe("MCP getVerifiedUserId", () => {
  test("recusa sessão anônima e sessão com MFA pendente, e retorna userId quando verificada", async () => {
    const authTest = createAuthTest();

    expect(await authTest.client.query(internal.authSession.getVerifiedUserId, {})).toBeNull();

    const userId = await registerUser(authTest, "mcp-user@mmlo.app");
    const { as: verifiedAs } = await signIn(authTest.client, "mcp-user@mmlo.app");
    expect(await verifiedAs.query(internal.authSession.getVerifiedUserId, {})).toBe(userId);

    const strictTenant = await authTest.root.mutation(internal.tenants.create, {
      actor: SYSTEM,
      slug: "strict-mcp",
      name: "Strict",
      mfaPolicy: "required",
    });
    await authTest.root.mutation(internal.tenants.addMember, {
      actor: SYSTEM,
      tenantId: strictTenant,
      userId,
      role: "admin",
    });

    const { as: pendingAs } = await signIn(authTest.client, "mcp-user@mmlo.app");
    expect(await pendingAs.query(internal.authSession.getVerifiedUserId, {})).toBeNull();
  });
});
