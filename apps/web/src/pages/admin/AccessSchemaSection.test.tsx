import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { getFunctionName, type FunctionReference } from "convex/server";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Id } from "../../lib/convexApi";
import { AccessSchemaSection } from "./AccessSchemaSection";

const TENANT_ID = "tenant_1" as Id<"tenants">;
const CLIENT_ID = "client_1" as Id<"clients">;

const mockNotify = vi.fn();
const mockMutationFn = vi.fn();
let queryResolver: (name: string, args: unknown) => unknown = () => undefined;

vi.mock("./AdminContext", () => ({
  useAdminContext: () => ({
    isSuperAdmin: true,
    tenants: [{ _id: TENANT_ID, name: "MMLO", slug: "mmlo" }],
    selectedTenant: { _id: TENANT_ID, name: "MMLO", slug: "mmlo" },
    selectedTenantId: TENANT_ID,
    setSelectedTenantId: vi.fn(),
    selectedClientId: CLIENT_ID,
    setSelectedClientId: vi.fn(),
    notify: mockNotify,
  }),
}));

vi.mock("convex/react", () => ({
  useQuery: (ref: FunctionReference<"query">, args: unknown) => {
    if (args === "skip") return undefined;
    return queryResolver(getFunctionName(ref), args);
  },
  useMutation: () => mockMutationFn,
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  queryResolver = () => undefined;
});

function renderSection() {
  return render(
    <MemoryRouter>
      <AccessSchemaSection />
    </MemoryRouter>,
  );
}

describe("AccessSchemaSection — nova UX", () => {
  it("exibe modelos prontos quando vazio e aplica Níveis de acesso ao clicar", async () => {
    queryResolver = (name) => {
      if (name === "admin/clients:listByTenant") {
        return [{ _id: CLIENT_ID, name: "Portal", clientId: "gk_1", tenantId: TENANT_ID }];
      }
      if (name === "admin/entities:listTypes") return [];
      return null;
    };
    mockMutationFn.mockResolvedValueOnce(1);

    renderSection();

    fireEvent.click(screen.getByRole("button", { name: /níveis de acesso/i }));
    expect(screen.getByDisplayValue("Administrador")).toBeInTheDocument();
    expect(screen.getByDisplayValue("Editor")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /salvar schema/i }));
    await waitFor(() => {
      expect(mockMutationFn).toHaveBeenCalledWith(
        expect.objectContaining({
          clientId: CLIENT_ID,
          permissions: expect.arrayContaining([
            expect.objectContaining({ key: "read" }),
            expect.objectContaining({ key: "write", requires: "read" }),
          ]),
          profiles: expect.arrayContaining([
            expect.objectContaining({
              key: "admin",
              managesUsers: true,
              defaultPermissions: ["read", "write"],
            }),
          ]),
        }),
      );
    });
  });

  it("mostra tipos de entidade com contagem real, cria tipo inline e vincula dimensão por drag-and-drop", async () => {
    queryResolver = (name, args) => {
      if (name === "admin/clients:listByTenant") {
        return [{ _id: CLIENT_ID, name: "Portal", clientId: "gk_1", tenantId: TENANT_ID }];
      }
      if (name === "admin/entities:listTypes") {
        return [{ _id: "et_1", key: "loja", name: "Loja", tenantId: TENANT_ID }];
      }
      if (name === "admin/entities:listByType" && (args as { type?: string })?.type === "loja") {
        return [
          { _id: "e1", name: "Loja A", type: "loja" },
          { _id: "e2", name: "Loja B", type: "loja" },
        ];
      }
      return null;
    };
    mockMutationFn.mockResolvedValueOnce("et_2");

    renderSection();

    expect(screen.getByText(/loja · 2 itens/i)).toBeInTheDocument();

    // Cria novo tipo de entidade inline
    fireEvent.click(screen.getByRole("button", { name: /novo tipo de entidade/i }));
    fireEvent.change(screen.getByPlaceholderText(/nome \(ex: regional\)/i), {
      target: { value: "Regional" },
    });
    fireEvent.click(screen.getByRole("button", { name: /criar tipo/i }));

    await waitFor(() => {
      expect(mockMutationFn).toHaveBeenCalledWith({
        tenantId: TENANT_ID,
        key: "regional",
        name: "Regional",
      });
    });

    // Usa tipo existente como dimensão e arrasta para dentro de um perfil
    fireEvent.click(screen.getByRole("button", { name: /usar como dimensão/i }));
    fireEvent.click(screen.getByRole("button", { name: /^perfil$/i }));

    const dimChip = screen.getByTestId("draggable-dim-loja");
    const profileDropzone = screen.getByTestId("profile-dropzone-0");

    const dataStore: Record<string, string> = {};
    const dataTransfer = {
      setData: (type: string, val: string) => {
        dataStore[type] = val;
      },
      getData: (type: string) => dataStore[type] ?? "",
    };

    fireEvent.dragStart(dimChip, { dataTransfer });
    fireEvent.dragOver(profileDropzone, { dataTransfer });
    fireEvent.drop(profileDropzone, { dataTransfer });

    expect(screen.getByTestId("profile-dim-chip-0-loja")).toBeInTheDocument();
  });

  it("perfil ganha texto próprio de convite e salva no schema", async () => {
    queryResolver = (name) => {
      if (name === "admin/accessSchema:get") return null;
      if (name === "admin/clients:listByTenant") {
        return [{ _id: CLIENT_ID, name: "Portal", clientId: "gk_1", tenantId: TENANT_ID }];
      }
      if (name === "admin/entities:listTypes") return [];
      return null;
    };
    mockMutationFn.mockResolvedValueOnce(1);
    renderSection();
    fireEvent.click(screen.getByRole("button", { name: /níveis de acesso/i }));
    fireEvent.click(screen.getAllByRole("button", { name: /regras avançadas/i })[1]!);
    fireEvent.change(screen.getByLabelText("Quem convida"), {
      target: { value: "Oficina Exemplo" },
    });
    fireEvent.change(screen.getByLabelText("Para quê"), {
      target: { value: "acompanhar seu carro" },
    });
    fireEvent.click(screen.getByRole("button", { name: /salvar schema/i }));
    await waitFor(() =>
      expect(mockMutationFn).toHaveBeenCalledWith(
        expect.objectContaining({
          profiles: expect.arrayContaining([
            expect.objectContaining({
              key: "editor",
              invite: { sender: "Oficina Exemplo", purpose: "acompanhar seu carro" },
            }),
          ]),
        }),
      ),
    );
  });

  it("abre guia visual Como funciona e modal Ver JSON", () => {
    queryResolver = (name) => {
      if (name === "admin/clients:listByTenant") {
        return [{ _id: CLIENT_ID, name: "Portal", clientId: "gk_1", tenantId: TENANT_ID }];
      }
      if (name === "admin/entities:listTypes") return [];
      return null;
    };

    renderSection();

    fireEvent.click(screen.getByRole("button", { name: /como funciona/i }));
    expect(
      screen.getByRole("heading", { name: /como funcionam as regras de acesso/i }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /carregar exemplo interativo/i }));

    expect(screen.getByDisplayValue("Gerente")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /ver json/i }));
    expect(screen.getByTestId("schema-raw-json").textContent).toContain('"gerente"');
  });

  it("dimensão aceita outro tipo e trava em empresas, e salva isso no schema", async () => {
    queryResolver = (name) => {
      if (name === "admin/clients:listByTenant") {
        return [{ _id: CLIENT_ID, name: "Portal", clientId: "gk_1", tenantId: TENANT_ID }];
      }
      if (name === "admin/accessSchema:get") {
        return {
          _id: "s1",
          version: 1,
          profiles: [{ key: "membro", dimensions: ["time"] }],
          permissions: [],
          dimensions: [{ key: "time", name: "Time", entityType: "departamento" }],
        };
      }
      if (name === "admin/entities:listTypes") {
        return [
          { _id: "et_e", key: "empresa", name: "Empresa", tenantId: TENANT_ID },
          { _id: "et_d", key: "departamento", name: "Departamento", tenantId: TENANT_ID },
          { _id: "et_a", key: "area", name: "Área", tenantId: TENANT_ID },
        ];
      }
      if (name === "admin/entities:listAll") {
        return [
          { _id: "e_inbot", name: "InBot", type: "empresa" },
          { _id: "e_azul", name: "Azul", type: "empresa" },
          { _id: "e_dev", name: "Desenvolvimento", type: "departamento", parentId: "e_inbot" },
        ];
      }
      return null;
    };
    mockMutationFn.mockResolvedValueOnce(2);

    renderSection();

    fireEvent.click(screen.getByRole("checkbox", { name: /também aceita área/i }));
    fireEvent.click(screen.getByRole("checkbox", { name: /travar em inbot/i }));
    expect(screen.queryByRole("checkbox", { name: /travar em desenvolvimento/i })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /salvar schema/i }));

    await waitFor(() => {
      expect(mockMutationFn).toHaveBeenCalledWith(
        expect.objectContaining({
          dimensions: [
            {
              key: "time",
              name: "Time",
              entityType: "departamento",
              entityTypes: ["departamento", "area"],
              within: ["e_inbot"],
            },
          ],
        }),
      );
    });
  });

  it("edita permissões com requires e configura aceita/vem marcada no perfil", async () => {
    queryResolver = (name) => {
      if (name === "admin/clients:listByTenant") {
        return [{ _id: CLIENT_ID, name: "Portal", clientId: "gk_1", tenantId: TENANT_ID }];
      }
      if (name === "admin/accessSchema:get") {
        return {
          _id: "s1",
          version: 1,
          profiles: [{ key: "membro", name: "Membro", dimensions: [] }],
          permissions: [
            { key: "homologacao", description: "Homologação" },
            { key: "editor", description: "Editor", requires: "homologacao" },
          ],
          dimensions: [],
        };
      }
      if (name === "admin/entities:listTypes") return [];
      return null;
    };
    mockMutationFn.mockResolvedValueOnce(2);

    renderSection();

    expect(screen.getByRole("heading", { name: /^permissões$/i })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: /^escopos$/i })).toBeNull();
    expect(screen.queryByRole("heading", { name: /^modificadores$/i })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /regras avançadas do perfil/i }));
    // Marca "aceita" para editor -> puxa homologacao automaticamente
    fireEvent.click(screen.getByRole("checkbox", { name: /aceita editor/i }));
    expect(screen.getByRole("checkbox", { name: /aceita homologacao/i })).toBeChecked();

    // Marca "vem marcada" para editor -> puxa homologacao automaticamente
    fireEvent.click(screen.getByRole("checkbox", { name: /vem marcada editor/i }));
    expect(screen.getByRole("checkbox", { name: /vem marcada homologacao/i })).toBeChecked();

    fireEvent.click(screen.getByRole("button", { name: /salvar schema/i }));
    await waitFor(() => {
      expect(mockMutationFn).toHaveBeenCalledWith(
        expect.objectContaining({
          permissions: [
            { key: "homologacao", description: "Homologação" },
            { key: "editor", description: "Editor", requires: "homologacao" },
          ],
          profiles: [
            expect.objectContaining({
              key: "membro",
              permissions: ["homologacao", "editor"],
              defaultPermissions: ["homologacao", "editor"],
            }),
          ],
        }),
      );
    });
  });
});
