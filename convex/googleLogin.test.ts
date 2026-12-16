import { describe, expect, test } from "vitest";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { createAuthTest } from "../tests/auth/setup";
import { findUserIdByEmail, getPrimaryEmail } from "./lib/userEmails";
import { evaluateMfaRequirement } from "./authSession";

const profile = (over: Partial<Record<string, unknown>> = {}) => ({
  id: "google-sub-1",
  email: "Ana@Gmail.com",
  emailVerified: true,
  name: "Ana",
  ...over,
});

describe("login com Google: criação e vínculo", () => {
  test("conta nova: cria o usuário e guarda a identidade Google", async () => {
    const { root: t } = createAuthTest();
    const userId = await t.mutation(internal.users.createUserGoogle, {
      method: { name: "google", profile: profile() },
    });
    const identities = await t.run((ctx) =>
      ctx.db
        .query("googleIdentities")
        .withIndex("by_userId", (q) => q.eq("userId", userId))
        .collect(),
    );
    expect(identities).toHaveLength(1);
    expect(identities[0]).toMatchObject({ sub: "google-sub-1", email: "ana@gmail.com" });
  });

  test("e-mail verificado de conta existente: devolve a mesma conta (vínculo)", async () => {
    const { root: t } = createAuthTest();
    const existing = await t.mutation(internal.users.createUserGoogle, {
      method: { name: "google", profile: profile({ id: "sub-a" }) },
    });
    const linked = await t.mutation(internal.users.createUserGoogle, {
      method: { name: "google", profile: profile({ id: "sub-b", email: "ana@gmail.com" }) },
    });
    expect(linked).toBe(existing);
    const users = await t.run((ctx) => ctx.db.query("users").collect());
    expect(users).toHaveLength(1);
  });

  test("e-mail não verificado pelo Google é recusado", async () => {
    const { root: t } = createAuthTest();
    await expect(
      t.mutation(internal.users.createUserGoogle, {
        method: { name: "google", profile: profile({ emailVerified: false }) },
      }),
    ).rejects.toThrow(/GOOGLE_EMAIL_NOT_VERIFIED/);
  });

  test("conta só-Google aparece na busca e no e-mail principal", async () => {
    const { root: t } = createAuthTest();
    const userId = await t.mutation(internal.users.createUserGoogle, {
      method: { name: "google", profile: profile() },
    });
    const found = await t.run((ctx) => findUserIdByEmail(ctx, "ana@gmail.com"));
    expect(found).toBe(userId);
    const primary = await t.run((ctx) => getPrimaryEmail(ctx, userId));
    expect(primary).toBe("ana@gmail.com");
  });

  test("login pelo Google dispensa MFA, inclusive de super admin", async () => {
    const { root: t } = createAuthTest();
    const userId: Id<"users"> = await t.mutation(internal.users.createUserGoogle, {
      method: { name: "google", profile: profile() },
    });
    await t.run(async (ctx) => {
      await ctx.db.insert("superAdmins", { userId });
    });
    const status = await t.run((ctx) =>
      evaluateMfaRequirement(ctx.db, { userId, authMethod: "google" }),
    );
    expect(status).toBe("not_required");
  });

  test("onSignIn registra o método google", async () => {
    const { root: t } = createAuthTest();
    const userId = await t.mutation(internal.users.createUserGoogle, {
      method: { name: "google", profile: profile() },
    });
    await t.mutation(internal.users.onSignIn, {
      method: { name: "google", profile: profile() },
      userId,
    });
    const user = await t.run((ctx) => ctx.db.get(userId));
    expect(user?.lastSignInMethod).toBe("google");
  });
});
