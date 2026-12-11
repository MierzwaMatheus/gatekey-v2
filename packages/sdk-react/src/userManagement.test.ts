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
});
