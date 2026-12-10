import { describe, expect, test } from "vitest";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { setupAccess, system } from "../tests/access/fixtures";

type Ctx = Awaited<ReturnType<typeof setupAccess>>;

const resolve = (s: Ctx, userId: Id<"users">) =>
  s.t.mutation(internal.access.resolveAccess, { userId, clientId: s.clientId });

const grantsOf = (s: Ctx, userId: Id<"users">) =>
  s.t.query(internal.grants.listForUserClient, { userId, clientId: s.clientId });

const accessRow = (s: Ctx, userId: Id<"users">) =>
  s.t.run((ctx) =>
    ctx.db
      .query("clientAccess")
      .withIndex("by_user_client", (q) => q.eq("userId", userId).eq("clientId", s.clientId))
      .unique(),
  );

async function auditActions(s: Ctx) {
  const entries = await s.t.query(internal.audit.listByClient, { clientId: s.clientId });
  return entries.map((e) => e.action);
}

async function sendInvite(s: Ctx, email: string, input: object) {
  return await s.t.action(internal.invites.send, {
    actor: system,
    clientId: s.clientId,
    email,
    profile: "admin",
    ...input,
  });
}

describe("resolveAccess com signupMode invite (padrão)", () => {
  test("sem grant nem convite: negado", async () => {
    const s = await setupAccess();
    const userId = await s.newUser("ana@x.com");
    expect(await resolve(s, userId)).toEqual({ status: "denied", reason: "NOT_INVITED" });
    expect(await grantsOf(s, userId)).toHaveLength(0);
  });

  test("com grant: permitido, com os grants e o gv", async () => {
    const s = await setupAccess();
    const userId = await s.newUser("ana@x.com");
    await s.t.mutation(internal.grants.grant, {
      actor: system,
      clientId: s.clientId,
      userId,
      ...s.gerenteDe(s.sul),
    });
    const r = await resolve(s, userId);
    expect(r).toMatchObject({ status: "allowed", gv: 1 });
    expect(r.status === "allowed" && r.grants.map((g) => g.profile)).toEqual(["gerente"]);
  });

  test("convite pendente do e-mail vira grant no primeiro acesso", async () => {
    const s = await setupAccess();
    const { inviteId } = await sendInvite(s, "Ana@X.com", s.gerenteDe(s.sul));
    const userId = await s.newUser("ana@x.com");
    const r = await resolve(s, userId);
    expect(r).toMatchObject({ status: "allowed" });
    expect(await grantsOf(s, userId)).toHaveLength(1);
    const invite = await s.t.run((ctx) => ctx.db.get("invites", inviteId));
    expect(invite).toMatchObject({ status: "accepted", acceptedBy: userId });
    expect(await auditActions(s)).toEqual(
      expect.arrayContaining(["invite.accepted", "grant.created"]),
    );
  });

  test("convite que não cabe mais fica pendente e os outros entram", async () => {
    const s = await setupAccess();
    const admin = await sendInvite(s, "ana@x.com", { profile: "admin" });
    const gerente = await sendInvite(s, "ana@x.com", s.gerenteDe(s.sul));
    const userId = await s.newUser("ana@x.com");
    const r = await resolve(s, userId);
    expect(r.status).toBe("allowed");
    expect((await grantsOf(s, userId)).map((g) => g.profile)).toEqual(["admin"]);
    const [a, g] = await s.t.run(async (ctx) => [
      await ctx.db.get("invites", admin.inviteId),
      await ctx.db.get("invites", gerente.inviteId),
    ]);
    expect(a?.status).toBe("accepted");
    expect(g?.status).toBe("pending");
  });

  test("convite de outro e-mail ou vencido não vale", async () => {
    const s = await setupAccess();
    await sendInvite(s, "bruno@x.com", {});
    const old = await sendInvite(s, "ana@x.com", {});
    await s.t.run((ctx) => ctx.db.patch("invites", old.inviteId, { expiresAt: Date.now() - 1 }));
    const userId = await s.newUser("ana@x.com");
    expect(await resolve(s, userId)).toEqual({ status: "denied", reason: "NOT_INVITED" });
  });

  test("client desativado: negado mesmo com grant", async () => {
    const s = await setupAccess();
    const userId = await s.newUser("ana@x.com");
    await s.t.mutation(internal.grants.grant, {
      actor: system,
      clientId: s.clientId,
      userId,
      profile: "admin",
    });
    await s.t.run((ctx) => ctx.db.patch("clients", s.clientId, { disabled: true }));
    expect(await resolve(s, userId)).toEqual({ status: "denied", reason: "CLIENT_DISABLED" });
  });
});

describe("resolveAccess com signupMode open e defaultProfile", () => {
  test("primeiro acesso ganha o defaultProfile uma vez só", async () => {
    const s = await setupAccess({ signupMode: "open", defaultProfile: "leitor" });
    const userId = await s.newUser("ana@x.com");
    const r = await resolve(s, userId);
    expect(r).toMatchObject({ status: "allowed", gv: 1 });
    expect((await grantsOf(s, userId)).map((g) => g.profile)).toEqual(["leitor"]);
    expect(await accessRow(s, userId)).toMatchObject({ status: "approved" });

    await resolve(s, userId);
    expect(await grantsOf(s, userId)).toHaveLength(1);

    const entries = await s.t.query(internal.audit.listByClient, { clientId: s.clientId });
    const created = entries.find((e) => e.action === "grant.created");
    expect(created).toMatchObject({ actor: { type: "user", userId } });
    expect(created?.details).toMatchObject({ source: "signup_open", profile: "leitor" });
  });

  test("quem teve os grants revogados não ganha o padrão de novo", async () => {
    const s = await setupAccess({ signupMode: "open", defaultProfile: "leitor" });
    const userId = await s.newUser("ana@x.com");
    await resolve(s, userId);
    const [g] = await grantsOf(s, userId);
    await s.t.mutation(internal.grants.revoke, { actor: system, grantId: g!._id });
    expect(await resolve(s, userId)).toEqual({ status: "denied", reason: "REVOKED" });
    expect(await grantsOf(s, userId)).toHaveLength(0);
  });

  test("sem accessSchema: negado sem criar nada", async () => {
    const s = await setupAccess({
      signupMode: "open",
      defaultProfile: "leitor",
      withSchema: false,
    });
    const userId = await s.newUser("ana@x.com");
    expect(await resolve(s, userId)).toEqual({ status: "denied", reason: "NO_ACCESS_SCHEMA" });
    expect(await accessRow(s, userId)).toBeNull();
  });
});

describe("resolveAccess com signupMode open sem defaultProfile", () => {
  test("primeiro acesso fica pendente, uma solicitação só", async () => {
    const s = await setupAccess({ signupMode: "open" });
    const userId = await s.newUser("ana@x.com");
    expect(await resolve(s, userId)).toEqual({ status: "pending" });
    expect(await resolve(s, userId)).toEqual({ status: "pending" });
    const rows = await s.t.run((ctx) => ctx.db.query("clientAccess").collect());
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: "pending", userId });
    expect((await auditActions(s)).filter((a) => a === "access.requested")).toHaveLength(1);
    expect(await grantsOf(s, userId)).toHaveLength(0);
  });

  test("admin aprova com um grant: vira permitido", async () => {
    const s = await setupAccess({ signupMode: "open" });
    const userId = await s.newUser("ana@x.com");
    await resolve(s, userId);
    const row = await accessRow(s, userId);
    const grantId = await s.t.mutation(internal.access.approve, {
      actor: system,
      accessId: row!._id,
      ...s.gerenteDe(s.sul),
    });
    expect(await accessRow(s, userId)).toMatchObject({
      status: "approved",
      decidedBy: system,
    });
    const r = await resolve(s, userId);
    expect(r.status === "allowed" && r.grants.map((g) => g._id)).toEqual([grantId]);
    expect(await auditActions(s)).toEqual(
      expect.arrayContaining(["access.approved", "grant.created"]),
    );
  });

  test("aprovação valida o grant contra o accessSchema e não muda nada se falhar", async () => {
    const s = await setupAccess({ signupMode: "open" });
    const userId = await s.newUser("ana@x.com");
    await resolve(s, userId);
    const row = await accessRow(s, userId);
    await expect(
      s.t.mutation(internal.access.approve, { actor: system, accessId: row!._id, profile: "x" }),
    ).rejects.toThrow(/UNKNOWN_PROFILE/);
    expect(await accessRow(s, userId)).toMatchObject({ status: "pending" });
  });

  test("admin recusa: negado; recusar de novo falha; aprovar depois ainda pode", async () => {
    const s = await setupAccess({ signupMode: "open" });
    const userId = await s.newUser("ana@x.com");
    await resolve(s, userId);
    const row = await accessRow(s, userId);
    await s.t.mutation(internal.access.reject, {
      actor: system,
      accessId: row!._id,
      reason: "não é da equipe",
    });
    expect(await resolve(s, userId)).toEqual({ status: "denied", reason: "REJECTED" });
    expect(await accessRow(s, userId)).toMatchObject({
      status: "rejected",
      reason: "não é da equipe",
    });
    await expect(
      s.t.mutation(internal.access.reject, { actor: system, accessId: row!._id }),
    ).rejects.toThrow(/ACCESS_NOT_PENDING/);
    expect(await auditActions(s)).toContain("access.rejected");

    await s.t.mutation(internal.access.approve, {
      actor: system,
      accessId: row!._id,
      profile: "leitor",
    });
    expect((await resolve(s, userId)).status).toBe("allowed");
  });

  test("aprovar o que já está aprovado falha", async () => {
    const s = await setupAccess({ signupMode: "open" });
    const userId = await s.newUser("ana@x.com");
    await resolve(s, userId);
    const row = await accessRow(s, userId);
    await s.t.mutation(internal.access.approve, {
      actor: system,
      accessId: row!._id,
      profile: "leitor",
    });
    await expect(
      s.t.mutation(internal.access.approve, {
        actor: system,
        accessId: row!._id,
        ...s.gerenteDe(s.sul),
      }),
    ).rejects.toThrow(/ACCESS_ALREADY_APPROVED/);
  });

  test("grant direto a quem estava pendente encerra a solicitação", async () => {
    const s = await setupAccess({ signupMode: "open" });
    const userId = await s.newUser("ana@x.com");
    await resolve(s, userId);
    await s.t.mutation(internal.grants.grant, {
      actor: system,
      clientId: s.clientId,
      userId,
      profile: "leitor",
    });
    expect(await accessRow(s, userId)).toMatchObject({ status: "approved" });
  });

  test("lista os pendentes do client, paginado", async () => {
    const s = await setupAccess({ signupMode: "open" });
    const ids: Id<"users">[] = [];
    for (const e of ["a@x.com", "b@x.com", "c@x.com"]) {
      const u = await s.newUser(e);
      ids.push(u);
      await resolve(s, u);
    }
    const row = await accessRow(s, ids[2]!);
    await s.t.mutation(internal.access.reject, { actor: system, accessId: row!._id });

    const first = await s.t.query(internal.access.listPendingByClient, {
      clientId: s.clientId,
      paginationOpts: { numItems: 1, cursor: null },
    });
    const second = await s.t.query(internal.access.listPendingByClient, {
      clientId: s.clientId,
      paginationOpts: { numItems: 5, cursor: first.continueCursor },
    });
    const users = [...first.page, ...second.page].map((r) => r.userId);
    expect(users.sort()).toEqual([ids[0], ids[1]].sort());
    expect(first.page[0]).toMatchObject({ user: { email: expect.any(String) } });
  });
});
