import { describe, expect, test } from "vitest";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { createOidcTest, createTenantAndClient, createVerifiedUser } from "../../tests/oidc/setup";

const system = { type: "system" as const };

describe("account.apps (Meus apps: qualquer usuário vê onde tem acesso)", () => {
  test("anônimo é recusado", async () => {
    const harness = createOidcTest();
    await expect(harness.client.query(api.account.apps.list, {})).rejects.toThrow(
      /UNAUTHENTICATED/,
    );
  });

  test("lista os apps com acesso, o endereço de entrada e a situação de cada um", async () => {
    const harness = createOidcTest();
    const { tenantId, clientDocId: short } = await createTenantAndClient(harness, {
      name: "MY·SHORT",
      redirectUris: [
        "https://short.mmlo.app/callback",
        "https://short.mmlo.com.br/callback",
        "http://127.0.0.1:5173/callback",
      ],
    });
    const other = async (name: string, host: string) =>
      await harness.root.mutation(internal.clients.create, {
        actor: system,
        tenantId,
        name,
        type: "public",
        redirectUris: [`https://${host}/callback`],
        signupMode: "open",
      });
    const tucano = await other("Tucano", "tucano.mmlo.app");
    const desligado = await other("Desligado", "off.mmlo.app");
    const semAcesso = await other("Outro", "outro.mmlo.app");
    for (const c of [tucano, desligado, semAcesso]) {
      await harness.root.mutation(internal.accessSchema.set, {
        actor: system,
        clientId: c,
        profiles: [{ key: "member", name: "Membro", dimensions: [] }],
        scopes: [],
        modifiers: [],
        dimensions: [],
      });
    }

    const ana = await createVerifiedUser(harness, "ana@mmlo.app");
    const bia = await createVerifiedUser(harness, "bia@mmlo.app");
    const give = async (clientId: Id<"clients">, userId: Id<"users">) =>
      await harness.root.mutation(internal.grants.setForUserClient, {
        actor: system,
        clientId,
        userId,
        grants: [{ profile: "member" }],
      });
    await give(short, ana.userId);
    await give(tucano, ana.userId);
    await give(desligado, ana.userId);
    await give(semAcesso, bia.userId);
    await harness.root.mutation(internal.suspension.suspend, {
      actor: system,
      clientId: tucano,
      userId: ana.userId,
    });
    await harness.root.mutation(internal.clients.update, {
      actor: system,
      clientId: desligado,
      disabled: true,
    });

    const apps = await ana.asUser.query(api.account.apps.list, {});
    expect(apps.map((a) => a.name)).toEqual(["MY·SHORT", "Tucano"]);
    expect(apps[0]).toMatchObject({
      tenantName: "Tenant mmlo",
      url: "https://short.mmlo.app",
      urls: ["https://short.mmlo.app", "https://short.mmlo.com.br"],
      profiles: ["member"],
      status: "active",
    });
    expect(apps[1]).toMatchObject({ url: "https://tucano.mmlo.app", status: "suspended" });

    const biaApps = await bia.asUser.query(api.account.apps.list, {});
    expect(biaApps.map((a) => a.name)).toEqual(["Outro"]);
    expect(biaApps[0]!.profiles).toEqual(["Membro"]);
  });
});
