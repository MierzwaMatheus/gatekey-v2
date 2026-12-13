import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { getFunctionName, type FunctionReference } from "convex/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { UsersSection } from "./UsersSection";

const mockNotify = vi.fn();
vi.mock("./AdminContext", () => ({
  useAdminContext: () => ({ selectedTenantId: "t1", notify: mockNotify }),
}));

const mockMutation = vi.fn();
let overview: unknown;

const users = [
  { userId: "u1", email: "ana@mmlo.app", name: "Ana", role: null, apps: 2, pending: 0 },
  { userId: "u2", email: "bia@mmlo.app", name: null, role: "admin", apps: 0, pending: 1 },
];

const departamentos = [
  { _id: "e_rh", name: "RH", type: "departamento" },
  { _id: "e_fin", name: "Financeiro", type: "departamento" },
];

let allEntities: unknown[] = departamentos;
const entityTypes = [
  { key: "empresa", name: "Empresa" },
  { key: "departamento", name: "Departamento" },
  { key: "area", name: "Área" },
];

const baseSchema = { permissions: [], dimensions: [] };

function makeOverview(gestaoGrants: unknown[]) {
  return {
    user: { userId: "u1", email: "ana@mmlo.app", name: "Ana" },
    apps: [
      {
        client: { _id: "c_gestao", clientId: "gestao", name: "Gestão", disabled: false },
        schema: {
          ...baseSchema,
          dimensions: [{ key: "departamento", name: "Departamentos", entityType: "departamento" }],
          permissions: [
            { key: "homologador", description: "Pode homologar?" },
            { key: "gestor", description: "É gestor do departamento?", requires: "homologador" },
          ],
          profiles: [
            { key: "admin", name: "Admin", dimensions: [] },
            {
              key: "comum",
              name: "Usuário comum",
              dimensions: ["departamento"],
              permissions: ["homologador", "gestor"],
              defaultPermissions: ["homologador"],
            },
          ],
        },
        grants: gestaoGrants,
        access: null,
      },
      {
        client: { _id: "c_short", clientId: "myshort", name: "MY·SHORT", disabled: false },
        schema: { ...baseSchema, profiles: [{ key: "usuario", name: "Usuário", dimensions: [] }] },
        grants: [],
        access: null,
      },
      {
        client: { _id: "c_tucano", clientId: "tucano", name: "Tucano", disabled: false },
        schema: {
          ...baseSchema,
          profiles: [
            { key: "root", name: "Root", dimensions: [] },
            { key: "admin", name: "Admin", dimensions: [] },
            { key: "usuario", name: "Usuário", dimensions: [] },
          ],
        },
        grants: [{ _id: "g2", profile: "usuario", permissions: [], dimensions: [] }],
        access: null,
      },
    ],
  };
}

vi.mock("convex/react", () => ({
  useQuery: (ref: FunctionReference<"query">, args: unknown) => {
    if (args === "skip") return undefined;
    const name = getFunctionName(ref);
    if (name === "admin/users:listByTenant") return users;
    if (name === "admin/users:overview") return overview;
    if (name === "admin/entities:listByType") return departamentos;
    if (name === "admin/entities:listAll") return allEntities;
    if (name === "admin/entities:listTypes") return entityTypes;
    return undefined;
  },
  useMutation: () => mockMutation,
  useAction: () => vi.fn(),
}));

afterEach(() => {
  allEntities = departamentos;
  cleanup();
  vi.clearAllMocks();
});

const grantFin = {
  _id: "g3",
  profile: "comum",
  permissions: ["homologador"],
  dimensions: [{ dimension: "departamento", entityId: "e_fin" }],
};

function openAna() {
  render(<UsersSection />);
  fireEvent.click(screen.getByRole("button", { name: /ana@mmlo\.app/i }));
}

describe("UsersSection (tela central de usuários)", () => {
  it("lista os usuários do tenant e abre o painel com todos os apps", () => {
    overview = makeOverview([grantFin]);
    render(<UsersSection />);
    expect(screen.getByText("bia@mmlo.app")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /ana@mmlo\.app/i }));
    expect(screen.getByRole("region", { name: "MY·SHORT" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Tucano" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Gestão" })).toBeInTheDocument();
  });

  it("app simples: liga o acesso com um clique, sem digitar ID", async () => {
    overview = makeOverview([]);
    openAna();
    const card = screen.getByRole("region", { name: "MY·SHORT" });
    fireEvent.click(within(card).getByRole("switch", { name: /acesso/i }));
    await waitFor(() =>
      expect(mockMutation).toHaveBeenCalledWith({
        clientId: "c_short",
        userId: "u1",
        grants: [{ profile: "usuario" }],
      }),
    );
  });

  it("app com níveis exclusivos: escolhe root, admin ou usuário", async () => {
    overview = makeOverview([]);
    openAna();
    const card = screen.getByRole("region", { name: "Tucano" });
    expect(within(card).getByRole("radio", { name: "Usuário" })).toBeChecked();
    fireEvent.click(within(card).getByRole("radio", { name: "Admin" }));
    await waitFor(() =>
      expect(mockMutation).toHaveBeenCalledWith({
        clientId: "c_tucano",
        userId: "u1",
        grants: [{ profile: "admin" }],
      }),
    );
  });

  it("app com departamentos: mostra o acesso atual e acrescenta outro departamento", async () => {
    overview = makeOverview([grantFin]);
    openAna();
    const card = screen.getByRole("region", { name: "Gestão" });
    expect(within(card).getByText(/Financeiro/)).toBeInTheDocument();
    expect(within(card).getByText(/Pode homologar\?/)).toBeInTheDocument();

    fireEvent.click(within(card).getByRole("button", { name: /adicionar acesso/i }));
    fireEvent.change(within(card).getByLabelText(/^perfil$/i), { target: { value: "comum" } });
    // defaultPermissions do perfil comum já vem marcada
    expect(within(card).getByRole("checkbox", { name: /pode homologar/i })).toBeChecked();
    fireEvent.change(within(card).getByLabelText(/departamentos/i), { target: { value: "e_rh" } });
    fireEvent.click(within(card).getByRole("checkbox", { name: /é gestor/i }));
    fireEvent.click(within(card).getByRole("button", { name: /salvar acesso/i }));

    await waitFor(() =>
      expect(mockMutation).toHaveBeenCalledWith({
        clientId: "c_gestao",
        userId: "u1",
        grants: [
          {
            profile: "comum",
            permissions: ["homologador"],
            dimensions: [{ dimension: "departamento", entityId: "e_fin" }],
          },
          {
            profile: "comum",
            permissions: ["homologador", "gestor"],
            dimensions: [{ dimension: "departamento", entityId: "e_rh" }],
          },
        ],
      }),
    );
  });

  it("perfil sem departamento aparece como acesso a todos", () => {
    overview = makeOverview([
      { _id: "g4", profile: "admin", permissions: [], dimensions: [] },
    ]);
    openAna();
    const card = screen.getByRole("region", { name: "Gestão" });
    expect(within(card).getByText(/todos os departamentos/i)).toBeInTheDocument();
  });

  it("tira o acesso a um departamento", async () => {
    overview = makeOverview([grantFin]);
    openAna();
    const card = screen.getByRole("region", { name: "Gestão" });
    fireEvent.click(within(card).getByRole("button", { name: /remover/i }));
    await waitFor(() =>
      expect(mockMutation).toHaveBeenCalledWith({ clientId: "c_gestao", userId: "u1", grants: [] }),
    );
  });

  it("permite promover usuário para Admin do tenant pelo painel lateral", async () => {
    overview = makeOverview([]);
    openAna();
    fireEvent.click(screen.getByRole("button", { name: /tornar admin do tenant/i }));
    await waitFor(() =>
      expect(mockMutation).toHaveBeenCalledWith({
        tenantId: "t1",
        userId: "u1",
        role: "admin",
      }),
    );
  });

  it("campo com área ou departamento travado na InBot: lista agrupada, sem o que está fora", () => {
    allEntities = [
      { _id: "e_inbot", name: "InBot", type: "empresa" },
      { _id: "e_azul", name: "Azul", type: "empresa" },
      { _id: "e_dev", name: "Desenvolvimento", type: "departamento", parentId: "e_inbot" },
      { _id: "e_bots", name: "Bots", type: "area", parentId: "e_inbot" },
      { _id: "e_vendas", name: "Vendas", type: "departamento", parentId: "e_azul" },
    ];
    const o = makeOverview([]) as { apps: { schema: { dimensions: unknown[] } }[] };
    o.apps[0]!.schema.dimensions = [
      {
        key: "departamento",
        name: "Departamentos",
        entityType: "departamento",
        entityTypes: ["departamento", "area"],
        within: ["e_inbot"],
      },
    ];
    overview = o;
    openAna();
    const card = screen.getByRole("region", { name: "Gestão" });
    fireEvent.click(within(card).getByRole("button", { name: /adicionar acesso/i }));
    fireEvent.change(within(card).getByLabelText(/^perfil$/i), { target: { value: "comum" } });
    const select = within(card).getByLabelText(/departamentos/i);
    const options = within(select)
      .getAllByRole("option")
      .map((x) => x.textContent);
    expect(options).toEqual(["Selecione...", "Desenvolvimento", "Bots"]);
    expect(within(select).getByRole("group", { name: "Departamento" })).toBeInTheDocument();
    expect(within(select).getByRole("group", { name: "Área" })).toBeInTheDocument();
  });
});
