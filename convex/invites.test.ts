import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { setupAccess, system } from "../tests/access/fixtures";
import { createMockInviteMailer, setInviteMailer, type MockInviteMailer } from "./lib/inviteMailer";
import { hashInviteToken } from "./lib/inviteTokens";

const DAY = 24 * 3600 * 1000;
let mailer: MockInviteMailer;
let restore: () => void;

beforeEach(() => {
  mailer = createMockInviteMailer();
  restore = setInviteMailer(mailer);
});
afterEach(() => restore());

type Ctx = Awaited<ReturnType<typeof setupAccess>>;

async function invite(
  { t, clientId }: Ctx,
  extra: Partial<{
    email: string;
    profile: string;
    permissions: string[];
    dimensions: { dimension: string; entityId: Id<"entities"> }[];
    expiresInSec: number;
  }> = {},
) {
  return await t.action(internal.invites.send, {
    actor: system,
    clientId,
    email: "Ana@Exemplo.com",
    profile: "admin",
    ...extra,
  });
}

const getInvite = (t: Ctx["t"], id: Id<"invites">) => t.run((ctx) => ctx.db.get("invites", id));

describe("invites.send", () => {
  test("cria convite pendente, guarda só o hash do token e manda o e-mail", async () => {
    const s = await setupAccess();
    const before = Date.now();
    const { inviteId, token, emailSent } = await invite(s, { permissions: ["pedidos:read"] });
    expect(emailSent).toBe(true);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);

    const doc = await getInvite(s.t, inviteId);
    expect(doc).toMatchObject({
      email: "ana@exemplo.com",
      profile: "admin",
      permissions: ["pedidos:read"],
      status: "pending",
      tokenHash: await hashInviteToken(token),
    });
    expect(doc?.scopes).toBeUndefined();
    expect(doc?.modifiers).toBeUndefined();
    expect(JSON.stringify(doc)).not.toContain(token);
    expect(doc!.expiresAt).toBeGreaterThanOrEqual(before + 7 * DAY);
    expect(doc!.expiresAt).toBeLessThanOrEqual(Date.now() + 7 * DAY);

    expect(mailer.sent).toHaveLength(1);
    expect(mailer.sent[0]).toMatchObject({
      to: "ana@exemplo.com",
      token,
      inviteId,
      tenant: { slug: "mmlo", name: "mmlo" },
      client: { name: "Vendas" },
    });

    const audit = await s.t.query(internal.audit.listByClient, { clientId: s.clientId });
    const entry = audit.find((a) => a.action === "invite.created");
    expect(entry).toMatchObject({ target: { type: "invite", id: inviteId } });
    expect(JSON.stringify(audit)).not.toContain(token);
  });

  test("dois convites têm tokens diferentes", async () => {
    const s = await setupAccess();
    const a = await invite(s, { email: "a@x.com" });
    const b = await invite(s, { email: "b@x.com" });
    expect(a.token).not.toBe(b.token);
  });

  test("valida perfil, permissões e dimensões contra o accessSchema", async () => {
    const s = await setupAccess();
    await expect(invite(s, { profile: "dono" })).rejects.toThrow(/UNKNOWN_PROFILE/);
    await expect(invite(s, { permissions: ["x:y"] })).rejects.toThrow(/UNKNOWN_PERMISSION/);
    await expect(invite(s, { profile: "gerente" })).rejects.toThrow(/MISSING_DIMENSION/);
    await expect(
      invite(s, {
        profile: "gerente",
        dimensions: [{ dimension: "regional", entityId: s.lojaSul }],
      }),
    ).rejects.toThrow(/INVALID_DIMENSION_VALUE/);
    await expect(invite(s, { email: "sem-arroba" })).rejects.toThrow(/INVALID_EMAIL/);
    expect(mailer.sent).toHaveLength(0);
  });

  test("expiração configurável dentro de 1 hora a 30 dias", async () => {
    const s = await setupAccess();
    const { inviteId } = await invite(s, { expiresInSec: 3600 });
    const doc = await getInvite(s.t, inviteId);
    expect(doc!.expiresAt - Date.now()).toBeLessThanOrEqual(3600 * 1000);
    await expect(invite(s, { email: "b@x.com", expiresInSec: 60 })).rejects.toThrow(
      /INVALID_EXPIRATION/,
    );
    await expect(invite(s, { email: "b@x.com", expiresInSec: 31 * 24 * 3600 })).rejects.toThrow(
      /INVALID_EXPIRATION/,
    );
  });

  test("recusa convite pendente igual para o mesmo e-mail", async () => {
    const s = await setupAccess();
    await invite(s, s.gerenteDe(s.sul));
    await expect(invite(s, { email: "ana@exemplo.com", ...s.gerenteDe(s.sul) })).rejects.toThrow(
      /DUPLICATE_INVITE/,
    );
    await invite(s, s.gerenteDe(s.norte));
  });

  test("falha no envio não desfaz o convite", async () => {
    const s = await setupAccess();
    mailer.failNext = true;
    const { inviteId, token, emailSent } = await invite(s);
    expect(emailSent).toBe(false);
    expect(token).toBeTruthy();
    expect((await getInvite(s.t, inviteId))?.status).toBe("pending");
  });
});

describe("invites.accept", () => {
  test("conta existente com o mesmo e-mail só ganha o grant e o gv sobe", async () => {
    const s = await setupAccess();
    const userId = await s.newUser("ana@exemplo.com");
    await s.t.mutation(internal.grants.grant, {
      actor: system,
      clientId: s.clientId,
      userId,
      ...s.gerenteDe(s.norte),
    });
    const gvBefore = await s.t.query(internal.grants.getVersion, { userId, clientId: s.clientId });
    const { inviteId, token } = await invite(s, s.gerenteDe(s.sul));

    const { grantId } = await s.t.mutation(internal.invites.accept, { token, userId });

    const grants = await s.t.query(internal.grants.listForUserClient, {
      userId,
      clientId: s.clientId,
    });
    expect(grants.map((g) => g._id)).toContain(grantId);
    expect(grants).toHaveLength(2);
    expect(await s.t.query(internal.grants.getVersion, { userId, clientId: s.clientId })).toBe(
      gvBefore + 1,
    );
    expect(await getInvite(s.t, inviteId)).toMatchObject({
      status: "accepted",
      acceptedBy: userId,
    });
    const users = await s.t.run((ctx) => ctx.db.query("users").collect());
    expect(users).toHaveLength(1);

    const audit = await s.t.query(internal.audit.listByClient, { clientId: s.clientId });
    expect(audit.map((a) => a.action)).toEqual(
      expect.arrayContaining(["invite.accepted", "grant.created"]),
    );
  });

  test("conta sem e-mail verificado não aceita convite", async () => {
    const s = await setupAccess();
    const userId = await s.newUser();
    const { token } = await invite(s);
    await expect(s.t.mutation(internal.invites.accept, { token, userId })).rejects.toThrow(
      /INVITE_EMAIL_MISMATCH/,
    );
  });

  test("recusa aceite por e-mail diferente e não muda nada", async () => {
    const s = await setupAccess();
    const userId = await s.newUser("bruno@exemplo.com");
    const { inviteId, token } = await invite(s);
    await expect(s.t.mutation(internal.invites.accept, { token, userId })).rejects.toThrow(
      /INVITE_EMAIL_MISMATCH/,
    );
    expect((await getInvite(s.t, inviteId))?.status).toBe("pending");
    expect(
      await s.t.query(internal.grants.listForUserClient, { userId, clientId: s.clientId }),
    ).toHaveLength(0);
  });

  test("token desconhecido, revogado, aceito ou vencido é recusado", async () => {
    const s = await setupAccess();
    const userId = await s.newUser("ana@exemplo.com");
    await expect(
      s.t.mutation(internal.invites.accept, { token: "nao-existe", userId }),
    ).rejects.toThrow(/INVITE_NOT_FOUND/);

    const revoked = await invite(s, s.gerenteDe(s.sul));
    await s.t.mutation(internal.invites.revoke, { actor: system, inviteId: revoked.inviteId });
    await expect(
      s.t.mutation(internal.invites.accept, { token: revoked.token, userId }),
    ).rejects.toThrow(/INVITE_NOT_PENDING/);

    const expired = await invite(s, s.gerenteDe(s.norte));
    await s.t.run((ctx) =>
      ctx.db.patch("invites", expired.inviteId, { expiresAt: Date.now() - 1 }),
    );
    await expect(
      s.t.mutation(internal.invites.accept, { token: expired.token, userId }),
    ).rejects.toThrow(/INVITE_EXPIRED/);

    const ok = await invite(s, { profile: "admin" });
    await s.t.mutation(internal.invites.accept, { token: ok.token, userId });
    await expect(
      s.t.mutation(internal.invites.accept, { token: ok.token, userId }),
    ).rejects.toThrow(/INVITE_NOT_PENDING/);
  });

  test("aceita convite legado (só com scopes/modifiers) convertendo em permissions", async () => {
    const s = await setupAccess();
    const userId = await s.newUser("ana@exemplo.com");
    const token = "legacy-invite-token-123";
    const tokenHash = await hashInviteToken(token);
    await s.t.run((ctx) =>
      ctx.db.insert("invites", {
        tenantId: s.tenantId,
        clientId: s.clientId,
        email: "ana@exemplo.com",
        profile: "admin",
        scopes: ["pedidos:read"],
        modifiers: ["somente_leitura"],
        dimensions: [],
        tokenHash,
        status: "pending",
        expiresAt: Date.now() + DAY,
      }),
    );
    await s.t.mutation(internal.invites.accept, { token, userId });
    const grants = await s.t.query(internal.grants.listForUserClient, {
      userId,
      clientId: s.clientId,
    });
    expect(grants).toHaveLength(1);
    expect(grants[0]?.permissions).toEqual(["pedidos:read", "somente_leitura"]);
    expect(grants[0]?.scopes).toBeUndefined();
    expect(grants[0]?.modifiers).toBeUndefined();
  });

  test("revalida no aceite: conflito com grant ganho depois do convite", async () => {
    const s = await setupAccess();
    const { token } = await invite(s, { profile: "admin" });
    const userId = await s.newUser("ana@exemplo.com");
    await s.t.mutation(internal.grants.grant, {
      actor: system,
      clientId: s.clientId,
      userId,
      ...s.gerenteDe(s.sul),
    });
    await expect(s.t.mutation(internal.invites.accept, { token, userId })).rejects.toThrow(
      /EXCLUSIVE_CONFLICT/,
    );
  });
});

describe("invites.revoke", () => {
  test("revoga convite pendente e registra no audit log", async () => {
    const s = await setupAccess();
    const { inviteId } = await invite(s);
    await s.t.mutation(internal.invites.revoke, { actor: system, inviteId });
    expect((await getInvite(s.t, inviteId))?.status).toBe("revoked");
    const audit = await s.t.query(internal.audit.listByClient, { clientId: s.clientId });
    expect(audit[0]).toMatchObject({ action: "invite.revoked", target: { id: inviteId } });
    await expect(
      s.t.mutation(internal.invites.revoke, { actor: system, inviteId }),
    ).rejects.toThrow(/INVITE_NOT_PENDING/);
  });
});

describe("invites.listPendingByClient", () => {
  test("lista só os pendentes e dentro do prazo, paginado", async () => {
    const s = await setupAccess();
    const a = await invite(s, { email: "a@x.com" });
    const b = await invite(s, { email: "b@x.com" });
    const c = await invite(s, { email: "c@x.com" });
    const revoked = await invite(s, { email: "d@x.com" });
    await s.t.mutation(internal.invites.revoke, { actor: system, inviteId: revoked.inviteId });
    const expired = await invite(s, { email: "e@x.com" });
    await s.t.run((ctx) =>
      ctx.db.patch("invites", expired.inviteId, { expiresAt: Date.now() - 1 }),
    );

    const first = await s.t.query(internal.invites.listPendingByClient, {
      clientId: s.clientId,
      paginationOpts: { numItems: 2, cursor: null },
    });
    expect(first.page).toHaveLength(2);
    expect(first.isDone).toBe(false);
    const second = await s.t.query(internal.invites.listPendingByClient, {
      clientId: s.clientId,
      paginationOpts: { numItems: 2, cursor: first.continueCursor },
    });
    const ids = [...first.page, ...second.page].map((i) => i._id).sort();
    expect(ids).toEqual([a.inviteId, b.inviteId, c.inviteId].sort());
    expect(JSON.stringify(first.page)).not.toContain("tokenHash");
  });
});

describe("invites.expireOverdue", () => {
  test("marca como vencidos os pendentes fora do prazo e registra no audit log", async () => {
    const s = await setupAccess();
    const old = await invite(s, { email: "a@x.com" });
    const fresh = await invite(s, { email: "b@x.com" });
    await s.t.run((ctx) => ctx.db.patch("invites", old.inviteId, { expiresAt: Date.now() - 1 }));
    const count = await s.t.mutation(internal.invites.expireOverdue, {});
    expect(count).toBe(1);
    expect((await getInvite(s.t, old.inviteId))?.status).toBe("expired");
    expect((await getInvite(s.t, fresh.inviteId))?.status).toBe("pending");
    const audit = await s.t.query(internal.audit.listByClient, { clientId: s.clientId });
    expect(audit[0]).toMatchObject({ action: "invite.expired", target: { id: old.inviteId } });
  });
});
