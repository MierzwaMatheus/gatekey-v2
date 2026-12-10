import mcpTest from "@convex-dev/mcp/test";
import { describe, expect, test } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { createAuthTest } from "../tests/auth/setup";
import { registerUser, signIn, SYSTEM } from "../tests/mfa/setup";

type RpcResponse = {
  result?: {
    tools?: Array<{ name: string }>;
    content?: Array<{ type: string; text: string }>;
    isError?: boolean;
  };
  error?: { code: number; message: string };
};

function setup() {
  process.env.CONVEX_SITE_URL = "https://test.convex.site";
  process.env.GATEKEY_KEY_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
  const authTest = createAuthTest();
  mcpTest.register(authTest.root);
  return authTest;
}

async function call(
  root: ReturnType<typeof createAuthTest>["root"],
  key: string,
  name: string,
  args: Record<string, unknown>,
) {
  const res = await root.fetch("/mcp", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: name === "tools/list" ? "tools/list" : "tools/call",
      params: name === "tools/list" ? {} : { name, arguments: args },
    }),
  });
  const body = (await res.json()) as RpcResponse;
  const text = body.result?.content?.[0]?.text ?? "";
  return { body, isError: body.result?.isError === true, text };
}

const json = (r: { isError: boolean; text: string }) => {
  expect(r.isError).toBe(false);
  return JSON.parse(r.text);
};

describe("MCP: novidades e notificações (T15)", () => {
  test("lista as tools novas e aplica autorização por tenant, confirm e audit com origem mcp", async () => {
    const authTest = setup();
    const { root, client } = authTest;
    const adminId = await registerUser(authTest, "admin@mmlo.app");
    const otherId = await registerUser(authTest, "outro@mmlo.app");
    const tenantId = await root.mutation(internal.tenants.create, {
      actor: SYSTEM,
      slug: "mmlo",
      name: "MMLO",
    });
    const otherTenant = await root.mutation(internal.tenants.create, {
      actor: SYSTEM,
      slug: "outro",
      name: "Outro",
    });
    await root.mutation(internal.tenants.addMember, {
      actor: SYSTEM,
      tenantId,
      userId: adminId,
      role: "admin",
    });
    await root.mutation(internal.tenants.addMember, {
      actor: SYSTEM,
      tenantId: otherTenant,
      userId: otherId,
      role: "admin",
    });
    const clientId: Id<"clients"> = await root.mutation(internal.clients.create, {
      actor: SYSTEM,
      tenantId,
      name: "App",
      type: "public",
      redirectUris: ["https://app.mmlo.app/cb"],
      signupMode: "invite",
    });
    await root.mutation(internal.accessSchema.set, {
      actor: SYSTEM,
      clientId,
      profiles: [{ key: "member", dimensions: [] }],
      scopes: [],
      modifiers: [],
      dimensions: [],
    });
    await root.mutation(internal.grants.grant, {
      actor: SYSTEM,
      clientId,
      userId: otherId,
      profile: "member",
      scopes: [],
    });

    const { as: asAdmin } = await signIn(client, "admin@mmlo.app");
    const { as: asOther } = await signIn(client, "outro@mmlo.app");
    const adminKey = (await asAdmin.action(api.mcp.createApiKey, { name: "a" })).apiKey;
    const otherKey = (await asOther.action(api.mcp.createApiKey, { name: "o" })).apiKey;

    const listed = await call(root, adminKey, "tools/list", {});
    const names = (listed.body.result?.tools ?? []).map((t) => t.name);
    expect(names).toEqual(
      expect.arrayContaining([
        "announcements_list",
        "announcements_create",
        "announcements_update",
        "announcements_remove",
        "notifications_list",
        "notifications_send",
      ]),
    );

    const forbidden = await call(root, otherKey, "announcements_create", {
      clientId,
      title: "x",
      description: "y",
      audience: { kind: "all" },
    });
    expect(forbidden.isError).toBe(true);
    expect(forbidden.text).toContain("FORBIDDEN");

    const created = json(
      await call(root, adminKey, "announcements_create", {
        clientId,
        title: "Nova tela",
        description: "Filtro por loja.",
        audience: { kind: "all" },
        expiresInDays: 10,
      }),
    ) as { announcementId: Id<"announcements">; recipientCount: number };
    expect(created.recipientCount).toBe(1);

    json(
      await call(root, adminKey, "announcements_update", {
        announcementId: created.announcementId,
        title: "Nova tela v2",
        description: "Filtro por loja.",
        audience: { kind: "all" },
        expiresInDays: 5,
      }),
    );
    const list = json(await call(root, adminKey, "announcements_list", { clientId })) as {
      title: string;
    }[];
    expect(list.map((a) => a.title)).toEqual(["Nova tela v2"]);

    const sent = json(
      await call(root, adminKey, "notifications_send", {
        clientId,
        title: "Manutenção",
        body: "22h",
        audience: { kind: "all" },
      }),
    ) as { recipientCount: number };
    expect(sent.recipientCount).toBe(1);
    const notifs = json(
      await call(root, adminKey, "notifications_list", { clientId }),
    ) as unknown[];
    expect(notifs).toHaveLength(1);

    const noConfirm = await call(root, adminKey, "announcements_remove", {
      announcementId: created.announcementId,
      confirm: false,
    });
    expect(noConfirm.isError).toBe(true);
    json(
      await call(root, adminKey, "announcements_remove", {
        announcementId: created.announcementId,
        confirm: true,
      }),
    );

    const audit = await root.run(async (ctx) => await ctx.db.query("auditLog").collect());
    for (const action of [
      "announcement.created",
      "announcement.updated",
      "announcement.deleted",
      "notification.created",
    ]) {
      const row = audit.find((a) => a.action === action);
      expect(row?.actor).toEqual({ type: "user", userId: adminId });
      expect((row?.details as { origin?: string }).origin).toBe("mcp");
    }
  });
});
