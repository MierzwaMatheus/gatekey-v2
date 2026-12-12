import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { getFunctionName, type FunctionReference } from "convex/server";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ClientAccessPage } from "./ClientAccessPage";

const mockNotify = vi.fn();
vi.mock("../AdminContext", () => ({
  useAdminContext: () => ({ selectedTenantId: "t1", notify: mockNotify }),
}));

const schema = {
  profiles: [
    { key: "root", name: "Root", dimensions: [], atLeastOne: true },
    {
      key: "gerente",
      name: "Gerente",
      description: "Cuida de uma regional",
      dimensions: ["regional"],
      modifiers: ["homologa", "exporta"],
    },
  ],
  scopes: [{ key: "pedidos:read", description: "Ler pedidos" }],
  modifiers: [
    { key: "homologa", description: "Pode homologar?" },
    { key: "exporta", description: "Pode exportar?" },
  ],
  dimensions: [{ key: "regional", name: "Regional", entityType: "regional" }],
};
const entities = [
  { _id: "e_sul", name: "Sul", type: "regional" },
  { _id: "e_norte", name: "Norte", type: "regional" },
];
const users = [
  { userId: "u1", email: "ana@x.com", name: "Ana", role: null, apps: 0, pending: 0 },
  { userId: "u2", email: "bia@x.com", name: null, role: null, apps: 1, pending: 0 },
  { userId: "u3", email: "caio@x.com", name: null, role: null, apps: 1, pending: 0 },
];
const invites = [{ inviteId: "i1", email: "leo@x.com", name: null, expiresAt: 0, apps: 0 }];
const rows = [
  {
    kind: "user",
    grantId: "g_bia",
    userId: "u2",
    email: "bia@x.com",
    name: null,
    suspended: false,
    profile: "root",
    scopes: [],
    modifiers: [],
    dimensions: [],
  },
  {
    kind: "user",
    grantId: "g_caio",
    userId: "u3",
    email: "caio@x.com",
    name: null,
    suspended: true,
    profile: "gerente",
    scopes: ["pedidos:read"],
    modifiers: ["homologa"],
    dimensions: [{ dimension: "regional", entityId: "e_norte" }],
  },
];

type Line = { target: { userId?: string; inviteId?: string }; mode?: string };
const mockMutation = vi.fn();

vi.mock("convex/react", () => ({
  useQuery: (ref: FunctionReference<"query">, args: unknown) => {
    if (args === "skip") return undefined;
    const name = getFunctionName(ref);
    if (name === "admin/clients:listByTenant")
      return [{ _id: "c1", name: "Vendas", clientId: "vendas" }];
    if (name === "admin/accessSchema:get") return schema;
    if (name === "admin/entities:listAll") return entities;
    if (name === "admin/entities:listByType") return entities;
    if (name === "admin/users:listByTenant") return users;
    if (name === "admin/users:listInvites") return invites;
    if (name === "admin/bulkAccess:listAppAccess") return rows;
    if (name === "admin/bulkAccess:previewAdd") {
      const { lines } = args as { lines: Line[] };
      return lines.map((l, line) => ({
        line,
        existing: l.target.userId === "u2" ? 1 : 0,
        status: l.target.userId === "u2" && l.mode !== "replace" ? "exclusive_conflict" : "ok",
      }));
    }
    if (name === "admin/bulkAccess:previewRevoke") {
      return {
        people: [
          {
            target: { userId: "u2" },
            email: "bia@x.com",
            removes: 1,
            remaining: 0,
            losesAll: true,
          },
        ],
        errors: [],
      };
    }
    return undefined;
  },
  useMutation: () => mockMutation,
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function renderPage() {
  render(
    <MemoryRouter initialEntries={["/admin/clients/c1/acessos"]}>
      <Routes>
        <Route path="/admin/clients/:clientId/acessos" element={<ClientAccessPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

function montarBase() {
  const base = screen.getByRole("region", { name: "Base do lote" });
  fireEvent.change(within(base).getByLabelText("Perfil"), { target: { value: "gerente" } });
  fireEvent.change(within(base).getByLabelText("Regional"), { target: { value: "e_sul" } });
  fireEvent.click(within(base).getByLabelText("Pode homologar?"));
}

describe("ClientAccessPage (acesso em lote)", () => {
  it("mostra os níveis do app e quem já tem acesso, com o suspenso marcado", () => {
    renderPage();
    const niveis = screen.getByRole("region", { name: "Níveis de acesso" });
    expect(within(niveis).getByText("Cuida de uma regional")).toBeInTheDocument();
    const atuais = screen.getByRole("region", { name: "Quem já tem acesso" });
    expect(within(atuais).getByText("bia@x.com")).toBeInTheDocument();
    expect(within(atuais).getByText("Norte")).toBeInTheDocument();
    expect(within(atuais).getByText(/suspenso/i)).toBeInTheDocument();
    expect(within(atuais).getByText("Ler pedidos")).toBeInTheDocument();
  });

  it("monta o lote, ajusta uma linha, resolve o conflito e salva tudo de uma vez", async () => {
    renderPage();
    montarBase();
    const pessoas = screen.getByRole("region", { name: "Pessoas do lote" });
    expect(within(pessoas).getByLabelText(/caio@x\.com/)).toBeDisabled();
    fireEvent.click(within(pessoas).getByLabelText(/ana@x\.com/));
    fireEvent.click(within(pessoas).getByLabelText(/bia@x\.com/));

    fireEvent.click(within(pessoas).getByRole("button", { name: "Ajustar ana@x.com" }));
    const ajuste = screen.getByRole("region", { name: "Ajuste de ana@x.com" });
    fireEvent.click(within(ajuste).getByLabelText("Pode homologar?"));
    fireEvent.click(within(ajuste).getByRole("button", { name: "Concluir" }));
    expect(within(pessoas).getByText("−Pode homologar?")).toBeInTheDocument();

    expect(within(pessoas).getByText(/não convive/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /salvar lote/i })).toBeDisabled();
    fireEvent.click(
      within(pessoas).getByRole("button", { name: "Substituir o acesso de bia@x.com" }),
    );

    fireEvent.click(screen.getByRole("button", { name: /salvar lote/i }));
    expect(screen.getByText(/1 pessoa\(s\) trocam o acesso atual/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Confirmar" }));
    await waitFor(() =>
      expect(mockMutation).toHaveBeenCalledWith({
        clientId: "c1",
        lines: [
          {
            target: { userId: "u1" },
            grant: {
              profile: "gerente",
              scopes: [],
              modifiers: [],
              dimensions: [{ dimension: "regional", entityId: "e_sul" }],
            },
            mode: "add",
          },
          {
            target: { userId: "u2" },
            grant: {
              profile: "gerente",
              scopes: [],
              modifiers: ["homologa"],
              dimensions: [{ dimension: "regional", entityId: "e_sul" }],
            },
            mode: "replace",
          },
        ],
      }),
    );
  });

  it("colar e-mails marca quem existe, inclui convidado e lista os desconhecidos", () => {
    renderPage();
    montarBase();
    const pessoas = screen.getByRole("region", { name: "Pessoas do lote" });
    fireEvent.change(within(pessoas).getByLabelText("Colar e-mails"), {
      target: { value: "ana@x.com\nleo@x.com\nzeca@x.com" },
    });
    fireEvent.click(within(pessoas).getByRole("button", { name: "Adicionar e-mails" }));
    expect(within(pessoas).getByRole("checkbox", { name: /ana@x\.com/ })).toBeChecked();
    expect(within(pessoas).getByRole("checkbox", { name: /leo@x\.com/ })).toBeChecked();
    expect(within(pessoas).getByText(/zeca@x\.com/)).toBeInTheDocument();
    expect(within(pessoas).getByText(/convidado/i)).toBeInTheDocument();
  });

  it("revoga os acessos marcados depois de mostrar o impacto", async () => {
    renderPage();
    const atuais = screen.getByRole("region", { name: "Quem já tem acesso" });
    fireEvent.click(within(atuais).getByLabelText("Selecionar acesso de bia@x.com · Root"));
    fireEvent.click(within(atuais).getByRole("button", { name: /revogar selecionados/i }));
    expect(screen.getByText(/1 pessoa perde todo o acesso/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Revogar" }));
    await waitFor(() =>
      expect(mockMutation).toHaveBeenCalledWith({
        clientId: "c1",
        items: [{ grantId: "g_bia" }],
      }),
    );
  });
});
