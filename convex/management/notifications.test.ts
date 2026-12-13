import { describe, expect, test } from "vitest";
import {
  api,
  auditRows,
  clientToken,
  createMgmtEnv,
  createSecondApp,
  grantTo,
  mkUser,
} from "../../tests/management/setup";

async function env() {
  const e = await createMgmtEnv();
  const token = await clientToken(e.harness, e.app);
  const call = (method: string, path: string, body?: unknown) =>
    api(e.harness, e.app.slug, token, method, path, body);
  const ana = await mkUser(e.harness);
  const beto = await mkUser(e.harness);
  await grantTo(e.harness, e.app.clientDocId, ana, "gerente", ["relatorios"]);
  await grantTo(e.harness, e.app.clientDocId, beto, "operador");
  return { ...e, token, call, ana, beto };
}

const msg = { title: "Manutenção", body: "O sistema fica fora do ar às 22h." };

describe("Management API: notificações", () => {
  test("para todos com grant: 201, grava com o app de origem e audita com ator client", async () => {
    const { call, harness, app } = await env();
    const res = await call("POST", "/notifications", {
      ...msg,
      link: "https://a.mmlo.app/aviso",
      audience: { kind: "all" },
    });
    expect(res.status).toBe(201);
    expect(res.json.data.recipientCount).toBe(2);
    const doc = await harness.root.run((ctx) => ctx.db.query("notifications").unique());
    expect(doc).toMatchObject({
      clientId: app.clientDocId,
      title: "Manutenção",
      link: "https://a.mmlo.app/aviso",
      audience: { kind: "all" },
      createdBy: { type: "client", clientId: app.clientDocId },
    });
    const row = (await auditRows(harness)).find((a) => a.action === "notification.created");
    expect(row?.actor).toEqual({ type: "client", clientId: app.clientDocId });
  });

  test("por userId, por perfil e por permissão", async () => {
    const { call, ana, beto } = await env();
    const byUser = await call("POST", "/notifications", {
      ...msg,
      audience: { kind: "users", userIds: [ana, beto] },
    });
    expect(byUser.json.data.recipientCount).toBe(2);
    const byProfile = await call("POST", "/notifications", {
      ...msg,
      audience: { kind: "grants", profiles: ["operador"] },
    });
    expect(byProfile.json.data.recipientCount).toBe(1);
    const byPermission = await call("POST", "/notifications", {
      ...msg,
      audience: { kind: "grants", permissions: ["relatorios"] },
    });
    expect(byPermission.json.data.recipientCount).toBe(1);
  });

  test("não notifica quem não tem grant no client (422 via 400 user_without_grant)", async () => {
    const { call, harness, ana } = await env();
    const semGrant = await mkUser(harness);
    const res = await call("POST", "/notifications", {
      ...msg,
      audience: { kind: "users", userIds: [ana, semGrant] },
    });
    expect(res.status).toBe(400);
    expect(res.json.error).toBe("user_without_grant");
    const stored = await harness.root.run((ctx) => ctx.db.query("notifications").collect());
    expect(stored).toHaveLength(0);
  });

  test("isolamento: usuário com grant só em OUTRO app não pode ser notificado", async () => {
    const { call, harness, app } = await env();
    const b = await createSecondApp(harness, app);
    const soNoB = await mkUser(harness);
    await grantTo(harness, b.clientDocId, soNoB, "gerente");
    const res = await call("POST", "/notifications", {
      ...msg,
      audience: { kind: "users", userIds: [soNoB] },
    });
    expect(res.status).toBe(400);
    expect(res.json.error).toBe("user_without_grant");
    // `all` do app A não conta o usuário do B
    const all = await call("POST", "/notifications", { ...msg, audience: { kind: "all" } });
    expect(all.json.data.recipientCount).toBe(2);
  });

  test("validações: audience, título, link, usuário inexistente", async () => {
    const { call } = await env();
    expect((await call("POST", "/notifications", msg)).json.error).toBe("invalid_request");
    expect(
      (await call("POST", "/notifications", { ...msg, audience: { kind: "x" } })).json.error,
    ).toBe("invalid_request");
    expect(
      (await call("POST", "/notifications", { ...msg, audience: { kind: "grants" } })).json.error,
    ).toBe("invalid_audience");
    expect(
      (
        await call("POST", "/notifications", {
          ...msg,
          audience: { kind: "grants", profiles: ["fantasma"] },
        })
      ).json.error,
    ).toBe("unknown_profile");
    expect(
      (await call("POST", "/notifications", { ...msg, title: "", audience: { kind: "all" } })).json
        .error,
    ).toBe("invalid_notification");
    expect(
      (
        await call("POST", "/notifications", {
          ...msg,
          link: "javascript:alert(1)",
          audience: { kind: "all" },
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await call("POST", "/notifications", {
          ...msg,
          audience: { kind: "users", userIds: ["lixo"] },
        })
      ).status,
    ).toBe(404);
  });
});
