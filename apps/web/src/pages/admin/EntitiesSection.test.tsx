import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { getFunctionName, type FunctionReference } from "convex/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Id } from "../../lib/convexApi";
import { EntitiesSection } from "./EntitiesSection";

const mockNotify = vi.fn();
const TENANT_ID = "tenant_1" as Id<"tenants">;

vi.mock("./AdminContext", () => ({
  useAdminContext: () => ({
    selectedTenantId: TENANT_ID,
    notify: mockNotify,
  }),
}));

const mockMutationFn = vi.fn();
let queryResolver: (name: string, args: unknown) => unknown = () => undefined;

vi.mock("convex/react", () => ({
  useQuery: (ref: FunctionReference<"query">, args: unknown) => {
    if (args === "skip") return undefined;
    return queryResolver(getFunctionName(ref), args);
  },
  useMutation: () => mockMutationFn,
}));

const TYPES = [
  { _id: "et_emp", _creationTime: 1, tenantId: TENANT_ID, key: "empresa", name: "Empresa" },
  { _id: "et_area", _creationTime: 2, tenantId: TENANT_ID, key: "area", name: "Área" },
  { _id: "et_sub", _creationTime: 3, tenantId: TENANT_ID, key: "equipe", name: "Equipe" },
];

const ENTITIES = [
  {
    _id: "ent_inbot",
    _creationTime: 1,
    tenantId: TENANT_ID,
    type: "empresa",
    name: "InBot",
    externalId: "inbot",
  },
  {
    _id: "ent_azul",
    _creationTime: 2,
    tenantId: TENANT_ID,
    type: "empresa",
    name: "Azul",
    externalId: "azul",
  },
  {
    _id: "ent_ux",
    _creationTime: 3,
    tenantId: TENANT_ID,
    type: "area",
    name: "UX",
    parentId: "ent_inbot",
    externalId: "inbot/ux",
  },
  {
    _id: "ent_qa",
    _creationTime: 4,
    tenantId: TENANT_ID,
    type: "area",
    name: "QA",
    parentId: "ent_inbot",
    externalId: "inbot/qa",
  },
  {
    _id: "ent_ti",
    _creationTime: 5,
    tenantId: TENANT_ID,
    type: "area",
    name: "TI",
    parentId: "ent_azul",
    externalId: "azul/ti",
  },
  {
    _id: "ent_solta",
    _creationTime: 6,
    tenantId: TENANT_ID,
    type: "area",
    name: "Área Global",
  },
  {
    _id: "ent_eq_ux",
    _creationTime: 7,
    tenantId: TENANT_ID,
    type: "equipe",
    name: "Design Conversacional",
    parentId: "ent_ux",
  },
];

function setupQueries() {
  queryResolver = (name) => {
    if (name === "admin/entities:listTypes") return TYPES;
    if (name === "admin/entities:listAll") return ENTITIES;
    return undefined;
  };
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  queryResolver = () => undefined;
});

describe("EntitiesSection", () => {
  it("seleciona pai por nome na criação sem exigir ID manual", async () => {
    setupQueries();
    mockMutationFn.mockResolvedValueOnce("ent_nova");

    render(<EntitiesSection />);

    // Muda para a aba Área
    fireEvent.click(screen.getByRole("button", { name: "Área (area)" }));

    fireEvent.change(screen.getByLabelText(/^nome$/i), { target: { value: "Projetos" } });
    fireEvent.change(screen.getByLabelText(/externalid/i), { target: { value: "inbot/projetos" } });

    const parentSelect = screen.getByLabelText(/^entidade pai/i);
    fireEvent.change(parentSelect, { target: { value: "ent_inbot" } });

    fireEvent.click(screen.getByRole("button", { name: /adicionar entidade/i }));

    await waitFor(() => {
      expect(mockMutationFn).toHaveBeenCalledWith({
        tenantId: TENANT_ID,
        type: "area",
        name: "Projetos",
        externalId: "inbot/projetos",
        parentId: "ent_inbot",
      });
    });
  });

  it("gera filtros dinâmicos de pai na aba de tipo com pais", () => {
    setupQueries();
    render(<EntitiesSection />);

    fireEvent.click(screen.getByRole("button", { name: "Área (area)" }));

    // Deve exibir todas as 4 áreas inicialmente
    expect(screen.getByTestId("entity-row-ent_ux")).toBeInTheDocument();
    expect(screen.getByTestId("entity-row-ent_qa")).toBeInTheDocument();
    expect(screen.getByTestId("entity-row-ent_ti")).toBeInTheDocument();
    expect(screen.getByTestId("entity-row-ent_solta")).toBeInTheDocument();

    // Filtra por "Sem pai"
    fireEvent.click(screen.getByRole("button", { name: /sem pai/i }));
    expect(screen.getByTestId("entity-row-ent_solta")).toBeInTheDocument();
    expect(screen.queryByTestId("entity-row-ent_ux")).not.toBeInTheDocument();

    // Filtra por "Com pai"
    fireEvent.click(screen.getByRole("button", { name: /com pai/i }));
    expect(screen.getByTestId("entity-row-ent_ux")).toBeInTheDocument();
    expect(screen.queryByTestId("entity-row-ent_solta")).not.toBeInTheDocument();

    // Filtra pelo pai específico "Azul"
    fireEvent.click(screen.getByRole("button", { name: /azul \(1\)/i }));
    expect(screen.getByTestId("entity-row-ent_ti")).toBeInTheDocument();
    expect(screen.queryByTestId("entity-row-ent_ux")).not.toBeInTheDocument();
  });

  it("expande entidade recursivamente mostrando filhos agrupados por tipo e cria filho inline com pai travado", async () => {
    setupQueries();
    mockMutationFn.mockResolvedValueOnce("ent_nova_area");

    render(<EntitiesSection />);

    // Aba inicial é Empresa: mostra InBot (2 filhos) e Azul (1 filho)
    const inbotRow = screen.getByTestId("entity-row-ent_inbot");
    expect(within(inbotRow).getByText("2 filhos")).toBeInTheDocument();

    // Expande InBot -> mostra áreas UX e QA agrupadas em "Área (2)"
    fireEvent.click(within(inbotRow).getByRole("button", { name: /expandir inbot/i }));
    expect(within(inbotRow).getByText("Área (2)")).toBeInTheDocument();
    expect(within(inbotRow).getByTestId("entity-row-ent_ux")).toBeInTheDocument();
    expect(within(inbotRow).getByTestId("entity-row-ent_qa")).toBeInTheDocument();

    // Expande UX recursivamente -> mostra Equipe (1): Design Conversacional
    const uxRow = within(inbotRow).getByTestId("entity-row-ent_ux");
    fireEvent.click(within(uxRow).getByRole("button", { name: /expandir ux/i }));
    expect(within(uxRow).getByText("Equipe (1)")).toBeInTheDocument();
    expect(within(uxRow).getByTestId("entity-row-ent_eq_ux")).toBeInTheDocument();

    // Abre criação inline dentro de InBot
    fireEvent.click(within(inbotRow).getByRole("button", { name: "Nova entidade aqui em InBot" }));
    const inlineForm = screen.getByTestId("inline-create-ent_inbot");
    expect(within(inlineForm).getByText(/dentro de inbot/i)).toBeInTheDocument();

    // Tipo pré-selecionado deve ser "area" (tipo dos filhos existentes)
    const typeSelect = within(inlineForm).getByLabelText(/tipo/i) as HTMLSelectElement;
    expect(typeSelect.value).toBe("area");

    fireEvent.change(within(inlineForm).getByLabelText(/nome/i), {
      target: { value: "Marketing" },
    });
    fireEvent.click(within(inlineForm).getByRole("button", { name: /^adicionar$/i }));

    await waitFor(() => {
      expect(mockMutationFn).toHaveBeenCalledWith({
        tenantId: TENANT_ID,
        type: "area",
        name: "Marketing",
        parentId: "ent_inbot",
      });
    });
  });

  it("permite editar e excluir uma entidade", async () => {
    setupQueries();
    mockMutationFn.mockResolvedValue("ent_solta");

    render(<EntitiesSection />);
    fireEvent.click(screen.getByRole("button", { name: "Área (area)" }));

    const soltaRow = screen.getByTestId("entity-row-ent_solta");
    fireEvent.click(within(soltaRow).getByRole("button", { name: /editar área global/i }));

    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(/^nome$/i), {
      target: { value: "Área Atualizada" },
    });
    fireEvent.change(within(dialog).getByLabelText(/entidade pai/i), {
      target: { value: "ent_azul" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: /salvar/i }));

    await waitFor(() => {
      expect(mockMutationFn).toHaveBeenCalledWith({
        tenantId: TENANT_ID,
        entityId: "ent_solta",
        name: "Área Atualizada",
        externalId: null,
        parentId: "ent_azul",
      });
    });

    fireEvent.click(within(soltaRow).getByRole("button", { name: /excluir área global/i }));
    const confirmDialog = screen.getByRole("dialog");
    fireEvent.click(within(confirmDialog).getByRole("button", { name: /confirmar exclusão/i }));

    await waitFor(() => {
      expect(mockMutationFn).toHaveBeenCalledWith({
        tenantId: TENANT_ID,
        entityId: "ent_solta",
      });
    });
  });

  it("autopreenche a chave em minúsculo com underline a partir do nome ao criar tipo de entidade", async () => {
    setupQueries();
    mockMutationFn.mockResolvedValueOnce("et_novo");

    render(<EntitiesSection />);

    const nameInput = screen.getByPlaceholderText(/nome \(ex: loja\)/i);
    const keyInput = screen.getByPlaceholderText(/chave \(ex: loja\)/i) as HTMLInputElement;

    // Nome vem antes da chave no DOM
    expect(
      nameInput.compareDocumentPosition(keyInput) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    fireEvent.change(nameInput, { target: { value: "Centro de Custo" } });
    expect(keyInput.value).toBe("centro_de_custo");

    // Se editar a chave manualmente, o nome não sobrescreve mais
    fireEvent.change(keyInput, { target: { value: "c_custo" } });
    fireEvent.change(nameInput, { target: { value: "Centro de Custo Geral" } });
    expect(keyInput.value).toBe("c_custo");

    fireEvent.click(screen.getByRole("button", { name: /^criar$/i }));

    await waitFor(() => {
      expect(mockMutationFn).toHaveBeenCalledWith({
        tenantId: TENANT_ID,
        name: "Centro de Custo Geral",
        key: "c_custo",
      });
    });
  });
});
