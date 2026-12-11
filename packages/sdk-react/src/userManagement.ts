import { GateKeyError } from "./client";

export type DelegatedGrantInput = {
  profile: string;
  scopes?: string[];
  modifiers?: string[];
  dimensions?: { dimension: string; entityId: string }[];
};

export type DelegatedUser = {
  userId: string;
  email: string | null;
  name: string | null;
  suspended: boolean;
  grants: {
    _id: string;
    profile: string;
    scopes: string[];
    modifiers: string[];
    dimensions: { dimension: string; entityId: string }[];
  }[];
};

export type DelegatedInvite = {
  inviteId: string;
  email: string;
  name: string | null;
  expiresAt: number;
  grants: DelegatedGrantInput[];
};

export type DelegatedEntity = {
  _id: string;
  name: string;
  type: string;
  parentId?: string;
};

export type UserManagementClientConfig = {
  issuer: string;
  getAccessToken: () => Promise<string | null> | string | null;
  fetch?: typeof fetch;
};

export function createUserManagementClient(config: UserManagementClientConfig) {
  const base = `${config.issuer.replace(/\/+$/, "")}/api/user-management`;
  const doFetch = config.fetch ?? globalThis.fetch;

  async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const token = await config.getAccessToken();
    if (!token) throw new GateKeyError("unauthenticated", "Token de acesso ausente.");
    const res = await doFetch(`${base}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      throw new GateKeyError(
        typeof data.error === "string" ? data.error : `http_${res.status}`,
        typeof data.message === "string" ? data.message : "Erro na API de gestão de usuários.",
      );
    }
    return data as T;
  }

  return {
    listUsers: async (): Promise<DelegatedUser[]> => {
      const res = await request<{ users: DelegatedUser[] }>("GET", "/users");
      return res.users;
    },
    listInvites: async (): Promise<DelegatedInvite[]> => {
      const res = await request<{ invites: DelegatedInvite[] }>("GET", "/invites");
      return res.invites;
    },
    listEntities: async (): Promise<DelegatedEntity[]> => {
      const res = await request<{ entities: DelegatedEntity[] }>("GET", "/entities");
      return res.entities;
    },
    inviteOrGrant: async (input: {
      email: string;
      name?: string;
      grants: DelegatedGrantInput[];
    }): Promise<
      | { kind: "granted"; userId: string }
      | { kind: "invited"; inviteId: string; link: string | null; emailSent: boolean }
    > => await request("POST", "/users/invite", input),
    setUserGrants: async (userId: string, grants: DelegatedGrantInput[]): Promise<{ gv: number }> =>
      await request("PUT", `/users/${encodeURIComponent(userId)}/grants`, { grants }),
    setInviteGrants: async (
      inviteId: string,
      grants: DelegatedGrantInput[],
    ): Promise<{ ok: boolean }> =>
      await request("PUT", `/invites/${encodeURIComponent(inviteId)}/grants`, { grants }),
  };
}
