import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import { internal } from "./_generated/api";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const system = { type: "system" as const };

async function setup() {
  const t = convexTest(schema, modules);
  const tenantId = await t.mutation(internal.tenants.create, {
    actor: system,
    slug: "mmlo",
    name: "mmlo",
  });
  return { t, tenantId };
}

const spa = {
  name: "Tucano",
  type: "public" as const,
  redirectUris: ["https://tucano.mmlo.com.br/callback"],
};

describe("clients.backchannelLogoutUri", () => {
  test("nasce sem URI e aceita https na criação", async () => {
    const { t, tenantId } = await setup();
    const a = await t.mutation(internal.clients.create, { actor: system, tenantId, ...spa });
    expect((await t.run((ctx) => ctx.db.get("clients", a)))?.backchannelLogoutUri).toBeUndefined();
    const b = await t.mutation(internal.clients.create, {
      actor: system,
      tenantId,
      ...spa,
      backchannelLogoutUri: "https://app.convex.site/gatekey/logout",
    });
    expect((await t.run((ctx) => ctx.db.get("clients", b)))?.backchannelLogoutUri).toBe(
      "https://app.convex.site/gatekey/logout",
    );
  });

  test("recusa http, localhost e IPs privados/loopback/link-local/metadata (SSRF)", async () => {
    const { t, tenantId } = await setup();
    for (const bad of [
      "http://127.0.0.1:3211/logout",
      "http://localhost:3211/logout",
      "https://localhost/logout",
      "https://sub.localhost/logout",
      "https://127.0.0.1/logout",
      "https://127.0.0.2/logout",
      "https://10.0.0.1/logout",
      "https://172.16.0.1/logout",
      "https://172.31.255.254/logout",
      "https://192.168.1.1/logout",
      "https://169.254.169.254/latest/meta-data/",
      "https://0.0.0.0/logout",
      "https://[::1]/logout",
      "https://[fc00::1]/logout",
      "https://[fd12:3456::1]/logout",
      "https://[fe80::1]/logout",
      "https://[::ffff:127.0.0.1]/logout",
      "https://[::ffff:169.254.169.254]/logout",
      "http://app.example.com/logout",
      "ftp://app.example.com/logout",
      "not a url",
      "https://app.example.com/logout#frag",
      "https://user:pass@app.example.com/logout",
    ]) {
      await expect(
        t.mutation(internal.clients.create, {
          actor: system,
          tenantId,
          ...spa,
          backchannelLogoutUri: bad,
        }),
      ).rejects.toThrow();
    }
  });

  test("update define, troca e limpa (null)", async () => {
    const { t, tenantId } = await setup();
    const id = await t.mutation(internal.clients.create, { actor: system, tenantId, ...spa });
    await t.mutation(internal.clients.update, {
      actor: system,
      clientId: id,
      backchannelLogoutUri: "https://app.example.com/a",
    });
    expect((await t.run((ctx) => ctx.db.get("clients", id)))?.backchannelLogoutUri).toBe(
      "https://app.example.com/a",
    );
    await expect(
      t.mutation(internal.clients.update, {
        actor: system,
        clientId: id,
        backchannelLogoutUri: "http://app.example.com/a",
      }),
    ).rejects.toThrow();
    await t.mutation(internal.clients.update, {
      actor: system,
      clientId: id,
      backchannelLogoutUri: null,
    });
    expect((await t.run((ctx) => ctx.db.get("clients", id)))?.backchannelLogoutUri).toBeUndefined();
  });
});
