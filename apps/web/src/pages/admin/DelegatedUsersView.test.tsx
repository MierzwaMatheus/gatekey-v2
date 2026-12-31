import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { getFunctionName, type FunctionReference } from "convex/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DelegatedUsersView } from "./DelegatedUsersView";

const mockNotify = vi.fn();
vi.mock("./AdminContext", () => ({
  useAdminContext: () => ({ selectedTenantId: null, notify: mockNotify }),
}));

const mockMutation = vi.fn();
const mockAction = vi.fn();

const managedApps = [
  {
    tenantId: "t1",
    tenantName: "InBot",
    tenantSlug: "inbot",
    client: { _id: "c_intable", clientId: "intable", name: "InTable", disabled: false },
    scopeKind: "scoped" as const,
    managerGrants: [
      { profile: "admin", dimensions: [{ dimension: "empresa", entityId: "e_azul" }] },
    ],
    schema: {
      permissions: [],
      dimensions: [
        { key: "empresa", name: "Empresa", entityType: "empresa" },
        { key: "area", name: "Área", entityType: "area", dependsOn: "empresa" },
      ],
      profiles: [
        { key: "root", name: "Root", dimensions: [], exclusive: true, managesUsers: true },
        {
          key: "admin",
          name: "Administrador da empresa",
          dimensions: ["empresa"],
          managesUsers: true,
        },
        {
          key: "acesso",
          name: "Acesso por área",
          dimensions: ["empresa", "area"],
          multiple: ["area"],
        },
      ],
    },
  },
];

const scopedUsers = [
  {
    userId: "u1",
    email: "joao@azul.com",
    name: "João Azul",
    suspended: false,
    grants: [
      {
        _id: "g1",
        profile: "acesso",
        permissions: [],
        dimensions: [
          { dimension: "empresa", entityId: "e_azul" },
          { dimension: "area", entityId: "e_rh" },
        ],
      },
    ],
  },
];

const scopedEntities = [
  { _id: "e_azul", name: "Empresa Azul", type: "empresa" },
  { _id: "e_rh", name: "RH Azul", type: "area", parentId: "e_azul" },
];

type PageArgs = { cursor?: string };
const singlePage = { "": { users: scopedUsers, nextCursor: null } };
let userPages: Record<string, unknown> = singlePage;

vi.mock("convex/react", () => ({
  useQuery: (ref: FunctionReference<"query">, args: unknown) => {
    if (args === "skip") return undefined;
    const name = getFunctionName(ref);
    if (name === "admin/delegated:myManagedApps") return managedApps;
    if (name === "admin/delegated:listScopedEntities") return scopedEntities;
    return undefined;
  },
  useQueries: (queries: Record<string, { query: FunctionReference<"query">; args: PageArgs }>) =>
    Object.fromEntries(
      Object.entries(queries).map(([key, { query, args }]) => [
        key,
        getFunctionName(query) === "admin/delegated:listUsersPage"
          ? userPages[args.cursor ?? ""]
          : { invites: [], nextCursor: null },
      ]),
    ),
  useMutation: () => mockMutation,
  useAction: () => mockAction,
}));

afterEach(() => {
  cleanup();
  userPages = singlePage;
  mockMutation.mockReset();
  mockAction.mockReset();
  mockNotify.mockReset();
});

describe("DelegatedUsersView", () => {
  it("lista usuários do escopo e abre o painel lateral apenas com perfis permitidos (sem Root)", () => {
    render(<DelegatedUsersView />);
    expect(screen.getByText("João Azul")).toBeInTheDocument();
    fireEvent.click(screen.getByText("João Azul"));
    expect(screen.getByRole("heading", { name: "João Azul" })).toBeInTheDocument();
    // Root não pode aparecer como opção para quem tem dimensão
    fireEvent.click(screen.getByRole("button", { name: /adicionar acesso/i }));
    expect(screen.queryByRole("option", { name: "Root" })).not.toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Administrador da empresa" })).toBeInTheDocument();
  });

  it("junta todas as páginas e avisa enquanto falta alguma", () => {
    const person = (n: string) => ({
      ...scopedUsers[0]!,
      userId: n,
      name: n,
      email: `${n}@azul.com`,
    });
    userPages = {
      "": { users: [person("Zeca")], nextCursor: "c1" },
      c1: { users: [person("Bia")], nextCursor: "c2" },
    };
    const { rerender } = render(<DelegatedUsersView />);
    expect(screen.getByText("Bia")).toBeInTheDocument();
    expect(screen.getByText(/carregando o restante/i)).toBeInTheDocument();

    userPages = { ...userPages, c2: { users: [person("Ana")], nextCursor: null } };
    rerender(<DelegatedUsersView />);
    expect(screen.queryByText(/carregando o restante/i)).not.toBeInTheDocument();
    const names = screen.getAllByText(/^(Ana|Bia|Zeca)$/).map((e) => e.textContent);
    expect(names).toEqual(["Ana", "Bia", "Zeca"]);
  });

  it("convida/adiciona usuário pelo e-mail com perfil dentro do escopo", async () => {
    mockAction.mockResolvedValue({
      kind: "invited",
      inviteId: "inv1",
      link: null,
      emailSent: true,
    });
    render(<DelegatedUsersView />);
    fireEvent.click(screen.getByRole("button", { name: /convidar/i }));
    fireEvent.change(screen.getByLabelText(/e-mail/i), { target: { value: "maria@azul.com" } });
    fireEvent.click(screen.getByRole("button", { name: /enviar/i }));
    await waitFor(() =>
      expect(mockAction).toHaveBeenCalledWith(
        expect.objectContaining({
          clientId: "c_intable",
          email: "maria@azul.com",
        }),
      ),
    );
  });
});
