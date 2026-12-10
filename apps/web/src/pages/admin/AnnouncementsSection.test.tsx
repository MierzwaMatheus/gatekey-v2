import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { getFunctionName, type FunctionReference } from "convex/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AnnouncementsSection } from "./AnnouncementsSection";

const CLIENT_ID = "client_1";
const mockNotify = vi.fn();
const calls: { name: string; args: Record<string, unknown> }[] = [];
let queries: Record<string, unknown> = {};

vi.mock("./AdminContext", () => ({
  useAdminContext: () => ({
    selectedTenantId: "tenant_1",
    selectedClientId: CLIENT_ID,
    setSelectedClientId: vi.fn(),
    notify: mockNotify,
  }),
}));

vi.mock("./ClientSelector", () => ({
  useTenantClients: () => ({
    clients: [{ _id: CLIENT_ID, name: "App A", clientId: "gk_a" }],
    selectedClientId: CLIENT_ID,
    setSelectedClientId: vi.fn(),
    selectedClient: { _id: CLIENT_ID, name: "App A", clientId: "gk_a" },
  }),
  ClientSelector: () => null,
}));

vi.mock("convex/react", () => ({
  useQuery: (ref: FunctionReference<"query">, args: unknown) =>
    args === "skip" ? undefined : queries[getFunctionName(ref)],
  useMutation: (ref: FunctionReference<"mutation">) => async (args: Record<string, unknown>) => {
    const name = getFunctionName(ref);
    calls.push({ name, args });
    if (name === "admin/announcements:create")
      return { announcementId: "a_new", recipientCount: 2 };
    if (name === "admin/notifications:send") return { notificationId: "n_new", recipientCount: 1 };
    return undefined;
  },
}));

afterEach(() => {
  cleanup();
  calls.length = 0;
  queries = {};
  mockNotify.mockReset();
});

const callsTo = (name: string) => calls.filter((c) => c.name === name).map((c) => c.args);

function setupQueries() {
  queries = {
    "admin/accessSchema:get": {
      profiles: [{ key: "gerente" }, { key: "operador" }],
      scopes: [{ key: "relatorios" }],
      modifiers: [],
      dimensions: [],
    },
    "admin/announcements:listByClient": [
      {
        _id: "a1",
        title: "Filtro por loja",
        description: "Agora dá.",
        imageUrls: [],
        audience: { kind: "all" },
        expiresAt: Date.now() + 86_400_000,
        createdAt: 1,
      },
    ],
    "admin/notifications:listByClient": [
      {
        _id: "n1",
        title: "Manutenção",
        body: "22h",
        audience: { kind: "all" },
        createdAt: 1,
        createdBy: { type: "client", clientId: CLIENT_ID },
      },
    ],
  };
}

describe("AnnouncementsSection (/admin/novidades)", () => {
  it("lista novidades e notificações do client", () => {
    setupQueries();
    render(<AnnouncementsSection />);
    expect(screen.getByText("Filtro por loja")).toBeInTheDocument();
    expect(screen.getByText("Manutenção")).toBeInTheDocument();
  });

  it("publica novidade para todos com prazo", async () => {
    setupQueries();
    render(<AnnouncementsSection />);
    const form = screen.getByRole("form", { name: "Nova novidade" });
    fireEvent.change(within(form).getByLabelText("Título"), { target: { value: "Modo escuro" } });
    fireEvent.change(within(form).getByLabelText("Descrição"), { target: { value: "Novo tema." } });
    fireEvent.click(within(form).getByRole("button", { name: "Publicar novidade" }));
    await waitFor(() => expect(callsTo("admin/announcements:create")).toHaveLength(1));
    const args = callsTo("admin/announcements:create")[0]!;
    expect(args).toMatchObject({
      clientId: CLIENT_ID,
      title: "Modo escuro",
      description: "Novo tema.",
      imageStorageIds: [],
      audience: { kind: "all" },
    });
    expect(args.expiresAt).toBeGreaterThan(Date.now());
    expect(mockNotify).toHaveBeenCalledWith("Novidade publicada", expect.stringContaining("2"));
  });

  it("publica novidade por perfil e escopo", async () => {
    setupQueries();
    render(<AnnouncementsSection />);
    const form = screen.getByRole("form", { name: "Nova novidade" });
    fireEvent.change(within(form).getByLabelText("Título"), { target: { value: "Relatórios" } });
    fireEvent.change(within(form).getByLabelText("Descrição"), { target: { value: "Novo." } });
    fireEvent.change(within(form).getByLabelText("Público"), { target: { value: "grants" } });
    fireEvent.click(within(form).getByLabelText("gerente"));
    fireEvent.click(within(form).getByLabelText("relatorios"));
    fireEvent.click(within(form).getByRole("button", { name: "Publicar novidade" }));
    await waitFor(() =>
      expect(callsTo("admin/announcements:create")[0]?.audience).toEqual({
        kind: "grants",
        profiles: ["gerente"],
        scopes: ["relatorios"],
      }),
    );
  });

  it("remove uma novidade", async () => {
    setupQueries();
    render(<AnnouncementsSection />);
    fireEvent.click(screen.getByRole("button", { name: "Remover Filtro por loja" }));
    await waitFor(() =>
      expect(callsTo("admin/announcements:remove")).toEqual([{ announcementId: "a1" }]),
    );
  });

  it("envia notificação para usuários escolhidos", async () => {
    setupQueries();
    render(<AnnouncementsSection />);
    const form = screen.getByRole("form", { name: "Nova notificação" });
    fireEvent.change(within(form).getByLabelText("Título"), { target: { value: "Aviso" } });
    fireEvent.change(within(form).getByLabelText("Mensagem"), { target: { value: "Oi" } });
    fireEvent.change(within(form).getByLabelText("Público"), { target: { value: "users" } });
    fireEvent.change(within(form).getByLabelText("IDs dos usuários"), {
      target: { value: "u1, u2\nu3" },
    });
    fireEvent.click(within(form).getByRole("button", { name: "Enviar notificação" }));
    await waitFor(() =>
      expect(callsTo("admin/notifications:send")).toEqual([
        {
          clientId: CLIENT_ID,
          title: "Aviso",
          body: "Oi",
          audience: { kind: "users", userIds: ["u1", "u2", "u3"] },
        },
      ]),
    );
  });
});
