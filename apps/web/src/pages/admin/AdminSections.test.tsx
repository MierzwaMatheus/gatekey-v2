import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { getFunctionName, type FunctionReference } from "convex/server";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Id } from "../../lib/convexApi";
import { AccessSchemaSection } from "./AccessSchemaSection";
import { AdminLayout } from "./AdminLayout";
import { ClientsSection } from "./ClientsSection";
import { InvitesSection } from "./InvitesSection";
import { PendingAccessSection } from "./PendingAccessSection";
import { TenantsSection } from "./TenantsSection";

const mockNotify = vi.fn();
const mockSetSelectedTenantId = vi.fn();
const mockSetSelectedClientId = vi.fn();
const mockSignOut = vi.fn();

const TENANT_ID = "tenant_1" as Id<"tenants">;
const CLIENT_ID = "client_1" as Id<"clients">;

const mockContext = {
  isSuperAdmin: true,
  tenants: [
    {
      _id: TENANT_ID,
      _creationTime: 1,
      slug: "mmlo",
      name: "MMLO",
      mfaPolicy: "optional" as const,
      sessionDefaults: {
        accessTokenTtlSec: 300,
        refreshIdleSec: 604800,
        refreshMaxSec: 2592000,
        ssoIdleSec: 604800,
        ssoMaxSec: 2592000,
      },
    },
  ],
  selectedTenant: {
    _id: TENANT_ID,
    _creationTime: 1,
    slug: "mmlo",
    name: "MMLO",
    mfaPolicy: "optional" as const,
    sessionDefaults: {
      accessTokenTtlSec: 300,
      refreshIdleSec: 604800,
      refreshMaxSec: 2592000,
      ssoIdleSec: 604800,
      ssoMaxSec: 2592000,
    },
  },
  selectedTenantId: TENANT_ID,
  setSelectedTenantId: mockSetSelectedTenantId,
  selectedClientId: CLIENT_ID,
  setSelectedClientId: mockSetSelectedClientId,
  notify: mockNotify,
};

vi.mock("./AdminContext", () => ({
  useAdminContext: () => mockContext,
}));

const mockActionFn = vi.fn();
const mockMutationFn = vi.fn();
let queryResolver: (name: string) => unknown = () => undefined;

vi.mock("convex/react", () => ({
  useConvexAuth: () => ({ isAuthenticated: true, isLoading: false }),
  useQuery: (ref: FunctionReference<"query">, args: unknown) => {
    if (args === "skip") return undefined;
    return queryResolver(getFunctionName(ref));
  },
  useMutation: () => mockMutationFn,
  useAction: () => mockActionFn,
}));

vi.mock("@convex-dev/auth/react", () => ({
  useAuthActions: () => ({ signOut: mockSignOut }),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  queryResolver = () => undefined;
});

describe("Painel /admin — seções", () => {
  it("TenantsSection cria novo tenant quando super admin", async () => {
    mockMutationFn.mockResolvedValueOnce("tenant_2");
    render(<TenantsSection />);

    expect(screen.getByText("MMLO")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /novo tenant/i }));
    fireEvent.change(screen.getByLabelText(/slug/i), { target: { value: "tucano" } });
    fireEvent.change(screen.getByLabelText(/nome/i), { target: { value: "Tucano" } });
    fireEvent.click(screen.getByRole("button", { name: /criar tenant/i }));

    await waitFor(() => {
      expect(mockMutationFn).toHaveBeenCalledWith({
        slug: "tucano",
        name: "Tucano",
        mfaPolicy: "optional",
      });
    });
  });

  it("ClientsSection cria client confidencial e exibe secret uma única vez", async () => {
    queryResolver = (name) => (name === "admin/clients:listByTenant" ? [] : undefined);
    mockActionFn.mockResolvedValueOnce({
      id: CLIENT_ID,
      clientId: "gk_abc123",
      secret: "super-secret-value-once",
    });

    render(
      <MemoryRouter>
        <ClientsSection />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole("button", { name: /novo client/i }));
    fireEvent.change(screen.getByLabelText(/^nome$/i), { target: { value: "MY·SHORT" } });
    // O ID do app é sugerido a partir do nome e pode ser editado.
    expect(screen.getByLabelText(/id do app/i)).toHaveValue("myshort");
    fireEvent.change(screen.getByLabelText(/id do app/i), { target: { value: "my-short" } });
    fireEvent.change(screen.getByLabelText(/tipo/i), { target: { value: "confidential" } });
    fireEvent.change(screen.getByLabelText(/^redirect uris/i), {
      target: { value: "https://myshort.mmlo.app/cb" },
    });
    fireEvent.click(screen.getByRole("button", { name: /criar client/i }));

    expect(await screen.findByText("super-secret-value-once")).toBeInTheDocument();
    expect(mockActionFn).toHaveBeenCalledWith(expect.objectContaining({ publicId: "my-short" }));
    expect(screen.getByText(/não será exibido novamente/i)).toBeInTheDocument();
  });

  it("ClientsSection liga o login com Google quando o tenant permite", async () => {
    queryResolver = (name) => (name === "admin/clients:listByTenant" ? [] : undefined);
    mockActionFn.mockResolvedValue({ id: CLIENT_ID, clientId: "gk_abc123", secret: null });
    render(
      <MemoryRouter>
        <ClientsSection />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole("button", { name: /novo client/i }));
    fireEvent.change(screen.getByLabelText(/^nome$/i), { target: { value: "Tucano" } });
    fireEvent.change(screen.getByLabelText(/^redirect uris/i), {
      target: { value: "https://tucano.mmlo.app/cb" },
    });
    const toggle = screen.getByLabelText(/aceitar login com google/i);
    expect(toggle).not.toBeChecked();
    fireEvent.click(toggle);
    fireEvent.click(screen.getByRole("button", { name: /criar client/i }));
    await waitFor(() =>
      expect(mockActionFn).toHaveBeenCalledWith(
        expect.objectContaining({ allowGoogleLogin: true }),
      ),
    );
  });

  it("ClientsSection trava o Google quando o tenant exige MFA", () => {
    queryResolver = (name) => (name === "admin/clients:listByTenant" ? [] : undefined);
    const original = mockContext.selectedTenant;
    (mockContext as { selectedTenant: unknown }).selectedTenant = {
      ...original,
      mfaPolicy: "required",
    };
    try {
      render(
        <MemoryRouter>
          <ClientsSection />
        </MemoryRouter>,
      );
      fireEvent.click(screen.getByRole("button", { name: /novo client/i }));
      expect(screen.getByLabelText(/aceitar login com google/i)).toBeDisabled();
      expect(screen.getByText(/travado: o tenant exige/i)).toBeInTheDocument();
    } finally {
      mockContext.selectedTenant = original;
    }
  });

  it("ClientsSection liga a exigência de MFA no app (#30)", async () => {
    queryResolver = (name) => (name === "admin/clients:listByTenant" ? [] : undefined);
    mockActionFn.mockResolvedValue({ id: CLIENT_ID, clientId: "gk_abc123", secret: null });
    const original = mockContext.selectedTenant;
    (mockContext as { selectedTenant: unknown }).selectedTenant = {
      ...original,
      mfaPolicy: "optional",
    };
    try {
      render(
        <MemoryRouter>
          <ClientsSection />
        </MemoryRouter>,
      );
      fireEvent.click(screen.getByRole("button", { name: /novo client/i }));
      fireEvent.change(screen.getByLabelText(/^nome$/i), { target: { value: "Financeiro" } });
      fireEvent.change(screen.getByLabelText(/^redirect uris/i), {
        target: { value: "https://fin.mmlo.app/cb" },
      });
      const toggle = screen.getByLabelText(/exigir verificação em duas etapas neste app/i);
      expect(toggle).not.toBeChecked();
      fireEvent.click(toggle);
      fireEvent.click(screen.getByRole("button", { name: /criar client/i }));
      await waitFor(() =>
        expect(mockActionFn).toHaveBeenCalledWith(expect.objectContaining({ requireMfa: true })),
      );
    } finally {
      mockContext.selectedTenant = original;
    }
  });

  it.each([
    ["off", /sem efeito: o tenant está com a verificação em duas etapas desligada/i],
    ["required", /sem efeito: o tenant já exige a verificação em duas etapas de todos/i],
  ])("ClientsSection trava a exigência de MFA com o tenant em %s", (mfaPolicy, reason) => {
    queryResolver = (name) => (name === "admin/clients:listByTenant" ? [] : undefined);
    const original = mockContext.selectedTenant;
    (mockContext as { selectedTenant: unknown }).selectedTenant = { ...original, mfaPolicy };
    try {
      render(
        <MemoryRouter>
          <ClientsSection />
        </MemoryRouter>,
      );
      fireEvent.click(screen.getByRole("button", { name: /novo client/i }));
      expect(screen.getByLabelText(/exigir verificação em duas etapas neste app/i)).toBeDisabled();
      expect(screen.getByText(reason)).toBeInTheDocument();
    } finally {
      mockContext.selectedTenant = original;
    }
  });

  it("ClientsSection envia a URL de back-channel logout (e vazio vira nada)", async () => {
    queryResolver = (name) => (name === "admin/clients:listByTenant" ? [] : undefined);
    mockActionFn.mockResolvedValue({ id: CLIENT_ID, clientId: "gk_abc123", secret: null });

    render(
      <MemoryRouter>
        <ClientsSection />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole("button", { name: /novo client/i }));
    fireEvent.change(screen.getByLabelText(/^nome$/i), { target: { value: "Tucano" } });
    fireEvent.change(screen.getByLabelText(/^redirect uris/i), {
      target: { value: "https://tucano.mmlo.app/cb" },
    });
    fireEvent.change(screen.getByLabelText(/back-channel logout/i), {
      target: { value: " https://tucano.convex.site/gatekey/logout " },
    });
    fireEvent.click(screen.getByRole("button", { name: /criar client/i }));

    await waitFor(() => {
      expect(mockActionFn).toHaveBeenCalledWith(
        expect.objectContaining({
          backchannelLogoutUri: "https://tucano.convex.site/gatekey/logout",
        }),
      );
    });
  });

  it("ClientsSection leva cada app para a tela de acesso em lote", () => {
    queryResolver = (name) =>
      name === "admin/clients:listByTenant"
        ? [
            {
              _id: CLIENT_ID,
              name: "Vendas",
              clientId: "vendas",
              type: "public",
              disabled: false,
              signupMode: "invite",
              userPrefsMode: "off",
              redirectUris: [],
              hasServerSecret: false,
            },
          ]
        : undefined;
    render(
      <MemoryRouter>
        <ClientsSection />
      </MemoryRouter>,
    );
    expect(screen.getByRole("link", { name: /liberar acesso em lote/i })).toHaveAttribute(
      "href",
      `/admin/clients/${CLIENT_ID}/acessos`,
    );
  });

  it("AccessSchemaSection adiciona perfil e salva schema", async () => {
    queryResolver = (name) => {
      if (name === "admin/clients:listByTenant") {
        return [{ _id: CLIENT_ID, name: "Portal", clientId: "gk_1", tenantId: TENANT_ID }];
      }
      if (name === "admin/entities:listTypes") return [];
      return null;
    };
    mockMutationFn.mockResolvedValueOnce(1);

    render(
      <MemoryRouter>
        <AccessSchemaSection />
      </MemoryRouter>,
    );

    expect(screen.getByRole("heading", { name: /regras de acesso/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^perfil$/i }));
    fireEvent.change(screen.getByPlaceholderText(/key \(ex: admin\)/i), {
      target: { value: "admin" },
    });
    fireEvent.click(screen.getByRole("button", { name: /salvar schema/i }));

    await waitFor(() => {
      expect(mockMutationFn).toHaveBeenCalledWith(
        expect.objectContaining({
          clientId: CLIENT_ID,
          profiles: [{ key: "admin", dimensions: [] }],
        }),
      );
    });
  });

  it("InvitesSection cria convite e exibe link para copiar", async () => {
    queryResolver = (name) => {
      if (name === "admin/clients:listByTenant") {
        return [{ _id: CLIENT_ID, name: "Portal", clientId: "gk_1", tenantId: TENANT_ID }];
      }
      if (name === "admin/accessSchema:get") {
        return {
          _id: "schema_1",
          profiles: [
            {
              key: "admin",
              dimensions: [],
              defaultPermissions: ["read"],
            },
          ],
          permissions: [
            { key: "read", description: "Visualizar" },
            { key: "write", description: "Editar", requires: "read" },
          ],
          dimensions: [],
        };
      }
      if (name === "admin/invites:listPendingByClient") {
        return { page: [], isDone: true, continueCursor: "" };
      }
      return undefined;
    };
    mockActionFn.mockResolvedValueOnce({
      inviteId: "inv_1",
      token: "tok_abc123",
      emailSent: true,
    });

    render(<InvitesSection />);

    fireEvent.click(screen.getByRole("button", { name: /criar convite/i }));
    fireEvent.change(screen.getByLabelText(/e-mail/i), {
      target: { value: "convidado@mmlo.app" },
    });
    fireEvent.change(screen.getByLabelText(/perfil/i), {
      target: { value: "admin" },
    });
    expect(screen.getByRole("checkbox", { name: /read/i })).toBeChecked();
    fireEvent.click(screen.getByRole("checkbox", { name: /write/i }));
    const submitBtns = screen.getAllByRole("button", { name: /criar convite/i });
    fireEvent.click(submitBtns[submitBtns.length - 1]!);

    expect(await screen.findByText(/\/login\?invite=tok_abc123/)).toBeInTheDocument();
    expect(mockActionFn).toHaveBeenCalledWith(
      expect.objectContaining({
        clientId: CLIENT_ID,
        email: "convidado@mmlo.app",
        profile: "admin",
        permissions: ["read", "write"],
      }),
    );
  });

  it("PendingAccessSection recusa solicitação pendente", async () => {
    queryResolver = (name) => {
      if (name === "admin/clients:listByTenant") {
        return [{ _id: CLIENT_ID, name: "Portal", clientId: "gk_1", tenantId: TENANT_ID }];
      }
      if (name === "admin/access:listPendingByClient") {
        return {
          page: [
            {
              _id: "acc_1",
              userId: "u_1",
              requestedAt: 1700000000000,
              user: { email: "pendente@mmlo.app" },
            },
          ],
          isDone: true,
          continueCursor: "",
        };
      }
      return undefined;
    };
    mockMutationFn.mockResolvedValueOnce(undefined);

    render(<PendingAccessSection />);

    expect(screen.getByText("pendente@mmlo.app")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /recusar/i }));
    fireEvent.change(screen.getByLabelText(/motivo/i), {
      target: { value: "Não autorizado" },
    });
    fireEvent.click(screen.getByRole("button", { name: /confirmar recusa/i }));

    await waitFor(() => {
      expect(mockMutationFn).toHaveBeenCalledWith({
        accessId: "acc_1",
        reason: "Não autorizado",
      });
    });
  });

  it("AdminLayout renderiza Sidebar com logo GateKey e rodapé mmlo", () => {
    queryResolver = (name) => {
      if (name === "auth:getCurrentSession") {
        return {
          sessionId: "s1",
          userId: "u1",
          email: "matheus@mmlo.app",
          authMethod: "emailPassword",
          mfaStatus: "not_required",
          mfaPending: false,
        };
      }
      if (name === "admin/tenants:me") {
        return { userId: "u1", isSuperAdmin: true };
      }
      if (name === "admin/tenants:list") {
        return mockContext.tenants;
      }
      return undefined;
    };

    render(
      <MemoryRouter initialEntries={["/admin/tenants"]}>
        <Routes>
          <Route path="/admin" element={<AdminLayout />}>
            <Route path="tenants" element={<div>Conteúdo Tenants</div>} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getAllByAltText("GateKey").length).toBeGreaterThan(0);
    expect(screen.getByText(/desenvolvido por/i)).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "mmlo" })).toBeInTheDocument();
    expect(screen.getByText("Conteúdo Tenants")).toBeInTheDocument();
    expect(screen.getAllByText("Regras de acesso").length).toBeGreaterThan(0);
    expect(screen.queryByText("Access Schema")).not.toBeInTheDocument();
  });
  it("AdminLayout mostra na barra lateral o nome e a cor escolhidos em Minha conta", () => {
    queryResolver = (name) => {
      if (name === "auth:getCurrentSession") {
        return {
          sessionId: "s1",
          userId: "u1",
          email: "matheus@mmlo.app",
          authMethod: "emailPassword",
          mfaStatus: "not_required",
          mfaPending: false,
        };
      }
      if (name === "admin/tenants:me") return { userId: "u1", isSuperAdmin: true };
      if (name === "admin/tenants:list") return mockContext.tenants;
      if (name === "account/prefs:get") {
        return { mode: "shared", name: "Matheus Lopes", accentColor: "#22d3ee", photoUrl: null };
      }
      return undefined;
    };
    render(
      <MemoryRouter initialEntries={["/admin/tenants"]}>
        <Routes>
          <Route path="/admin" element={<AdminLayout />}>
            <Route path="tenants" element={<div>Conteúdo Tenants</div>} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.getAllByText("Matheus Lopes").length).toBeGreaterThan(0);
    expect(document.documentElement.style.getPropertyValue("--gk-brand-color")).toBe("#22d3ee");
  });

  it("AdminLayout: conta sem papel de admin só vê Meus apps e Minha conta", () => {
    queryResolver = (name) => {
      if (name === "auth:getCurrentSession") {
        return {
          sessionId: "s1",
          userId: "u2",
          email: "qualquer@exemplo.com",
          authMethod: "emailPassword",
          mfaStatus: "not_required",
          mfaPending: false,
        };
      }
      if (name === "admin/tenants:me") return { userId: "u2", isSuperAdmin: false };
      if (name === "admin/tenants:list") return [];
      return undefined;
    };

    render(
      <MemoryRouter initialEntries={["/admin/tenants"]}>
        <Routes>
          <Route path="/admin" element={<AdminLayout />}>
            <Route path="tenants" element={<div>Conteúdo Tenants</div>} />
            <Route path="apps" element={<div>Conteúdo Meus apps</div>} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.queryByText("Conteúdo Tenants")).not.toBeInTheDocument();
    expect(screen.getByText("Conteúdo Meus apps")).toBeInTheDocument();
    expect(screen.queryByText("tenant_admin")).not.toBeInTheDocument();
    expect(screen.queryByText("Clients")).not.toBeInTheDocument();
    expect(screen.getAllByText("Meus apps").length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: /minha conta/i })).toBeInTheDocument();
  });
});
