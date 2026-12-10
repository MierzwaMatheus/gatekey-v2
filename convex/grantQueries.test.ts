import { describe, expect, test } from "vitest";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { setupAccess, system } from "../tests/access/fixtures";

describe("grants.listUsersByClient", () => {
  test("lista cada usuário com acesso uma vez, com os grants, paginado", async () => {
    const s = await setupAccess();
    const grant = (
      userId: Id<"users">,
      input: { profile: string; dimensions?: { dimension: string; entityId: Id<"entities"> }[] },
    ) =>
      s.t.mutation(internal.grants.grant, {
        actor: system,
        clientId: s.clientId,
        userId,
        ...input,
      });

    const ana = await s.newUser("ana@x.com");
    await grant(ana, s.gerenteDe(s.sul));
    await grant(ana, s.gerenteDe(s.norte));
    const bruno = await s.newUser("bruno@x.com");
    await grant(bruno, { profile: "admin" });
    const carla = await s.newUser("carla@x.com");
    await grant(carla, { profile: "leitor" });
    const revogado = await s.newUser("revogado@x.com");
    await grant(revogado, { profile: "leitor" });
    const [g] = await s.t.query(internal.grants.listForUserClient, {
      userId: revogado,
      clientId: s.clientId,
    });
    await s.t.mutation(internal.grants.revoke, { actor: system, grantId: g!._id });

    const first = await s.t.query(internal.grants.listUsersByClient, {
      clientId: s.clientId,
      paginationOpts: { numItems: 2, cursor: null },
    });
    expect(first.page).toHaveLength(2);
    expect(first.isDone).toBe(false);
    const second = await s.t.query(internal.grants.listUsersByClient, {
      clientId: s.clientId,
      paginationOpts: { numItems: 2, cursor: first.continueCursor },
    });
    expect(second.isDone).toBe(true);

    const all = [...first.page, ...second.page];
    expect(all.map((u) => u.userId).sort()).toEqual([ana, bruno, carla].sort());
    const anaRow = all.find((u) => u.userId === ana);
    expect(anaRow).toMatchObject({ email: "ana@x.com" });
    expect(anaRow?.grants).toHaveLength(2);
  });

  test("página exata termina com isDone", async () => {
    const s = await setupAccess();
    const ana = await s.newUser("ana@x.com");
    await s.t.mutation(internal.grants.grant, {
      actor: system,
      clientId: s.clientId,
      userId: ana,
      profile: "admin",
    });
    const r = await s.t.query(internal.grants.listUsersByClient, {
      clientId: s.clientId,
      paginationOpts: { numItems: 1, cursor: null },
    });
    expect(r.page).toHaveLength(1);
    expect(r.isDone).toBe(true);
  });

  test("cursor inválido é recusado", async () => {
    const s = await setupAccess();
    await expect(
      s.t.query(internal.grants.listUsersByClient, {
        clientId: s.clientId,
        paginationOpts: { numItems: 1, cursor: "lixo" },
      }),
    ).rejects.toThrow(/INVALID_CURSOR/);
  });
});
