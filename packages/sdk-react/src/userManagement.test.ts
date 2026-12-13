import { describe, expect, test, vi } from "vitest";
import { createUserManagementClient } from "./userManagement";

describe("createUserManagementClient", () => {
  test("chama os endpoints /api/user-management com Bearer token do usuário", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ users: [{ userId: "u1", email: "a@b.com", grants: [] }] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    const api = createUserManagementClient({
      issuer: "https://auth.mmlo.app/t/inbot",
      getAccessToken: async () => "tok-123",
      fetch: fetchMock,
    });

    const users = await api.listUsers();
    expect(users).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledWith(
      "https://auth.mmlo.app/t/inbot/api/user-management/users",
      expect.objectContaining({
        method: "GET",
        headers: expect.objectContaining({ Authorization: "Bearer tok-123" }),
      }),
    );
  });

  test("propaga erro estruturado quando o servidor retorna 403", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ error: "forbidden", message: "Fora do escopo." }), {
        status: 403,
        headers: { "Content-Type": "application/json" },
      }),
    );
    const api = createUserManagementClient({
      issuer: "https://auth.mmlo.app/t/inbot/",
      getAccessToken: async () => "tok-123",
      fetch: fetchMock,
    });
    await expect(api.setUserGrants("u1", [{ profile: "root" }])).rejects.toMatchObject({
      code: "forbidden",
      detail: "Fora do escopo.",
    });
  });

  test("envia e lê grants com permissions (sem scopes/modifiers)", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ gv: 3 }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            users: [
              {
                userId: "u1",
                email: "a@b.com",
                name: null,
                suspended: false,
                grants: [
                  { _id: "g1", profile: "editor", permissions: ["docs:ler"], dimensions: [] },
                ],
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );
    const api = createUserManagementClient({
      issuer: "https://auth.mmlo.app/t/inbot",
      getAccessToken: () => "tok-123",
      fetch: fetchMock,
    });

    await api.setUserGrants("u1", [{ profile: "editor", permissions: ["docs:ler"] }]);
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toEqual({
      grants: [{ profile: "editor", permissions: ["docs:ler"] }],
    });

    const users = await api.listUsers();
    const permissions: string[] = users[0]!.grants[0]!.permissions;
    expect(permissions).toEqual(["docs:ler"]);
  });
});
