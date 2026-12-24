import { GateKeyError } from "./client";

export type DelegatedGrantInput = {
  profile: string;
  permissions?: string[];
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
    permissions: string[];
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

export type DelegatedPageOptions = {
  /** Itens por página: 1 a 200 (padrão 100). */
  limit?: number;
  /** `nextCursor` da página anterior. */
  cursor?: string | null;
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

  const pageQuery = ({ limit, cursor }: DelegatedPageOptions) => {
    const params = new URLSearchParams();
    if (limit !== undefined) params.set("limit", String(limit));
    if (cursor) params.set("cursor", cursor);
    const query = params.toString();
    return query ? `?${query}` : "";
  };

  return {
    /** Todas as pessoas do gestor. Para listas grandes, prefira `listUsersPage`. */
    listUsers: async (): Promise<DelegatedUser[]> => {
      const res = await request<{ users: DelegatedUser[] }>("GET", "/users");
      return res.users;
    },
    /**
     * Uma página (até 200 pessoas). Pode vir menor que `limit`, até vazia, e ainda haver mais: só
     * `nextCursor: null` encerra.
     */
    listUsersPage: async (
      options: DelegatedPageOptions = {},
    ): Promise<{ users: DelegatedUser[]; nextCursor: string | null }> => {
      const res = await request<{ users: DelegatedUser[]; nextCursor?: string | null }>(
        "GET",
        `/users${pageQuery(options)}`,
      );
      return { users: res.users, nextCursor: res.nextCursor ?? null };
    },
    listInvites: async (): Promise<DelegatedInvite[]> => {
      const res = await request<{ invites: DelegatedInvite[] }>("GET", "/invites");
      return res.invites;
    },
    /** Uma página dos convites abertos; mesmas regras de `listUsersPage`. */
    listInvitesPage: async (
      options: DelegatedPageOptions = {},
    ): Promise<{ invites: DelegatedInvite[]; nextCursor: string | null }> => {
      const res = await request<{ invites: DelegatedInvite[]; nextCursor?: string | null }>(
        "GET",
        `/invites${pageQuery(options)}`,
      );
      return { invites: res.invites, nextCursor: res.nextCursor ?? null };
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
