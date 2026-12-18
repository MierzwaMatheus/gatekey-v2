import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  GateKeyProvider,
  GateKeyRealtimeProvider,
  NotificationBell,
  UserMenu,
  useAnnouncementHistory,
  WhatsNew,
} from "./index";
import { FakeRealtime, fakeGateKeyClient } from "./testing/fakes";

const PREFS = "sdk/prefs:get";
const NOTIFS = "sdk/notifications:list";
const NEWS = "sdk/announcements:listUnread";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  document.documentElement.removeAttribute("data-gk-theme");
  document.documentElement.style.removeProperty("--gk-accent");
});

function setup(token: string | null = "tok_1") {
  const gk = fakeGateKeyClient(token);
  const rt = new FakeRealtime();
  const wrap = (ui: ReactNode, applyPrefs = true) => (
    <GateKeyProvider
      client={gk.client}
      issuer="https://auth.mmlo.app/t/mmlo"
      clientId="gk_app"
      redirectUri="https://app/cb"
    >
      <GateKeyRealtimeProvider client={rt} applyPrefs={applyPrefs}>
        {ui}
      </GateKeyRealtimeProvider>
    </GateKeyProvider>
  );
  return { gk, rt, wrap };
}

const prefs = (over: Record<string, unknown> = {}) => ({
  mode: "shared",
  name: "Ana Souza",
  email: "ana@mmlo.app",
  photoUrl: null,
  theme: "dark",
  accentColor: "#b670f8",
  ...over,
});

describe("UserMenu", () => {
  it("assina as prefs com o access token e mostra iniciais, nome e e-mail", async () => {
    const { rt, wrap } = setup();
    rt.values.set(PREFS, prefs());
    render(wrap(<UserMenu />));
    const button = await screen.findByRole("button", { name: /menu do usuário/i });
    expect(button).toHaveTextContent("AS");
    expect([...rt.subs].find((s) => s.name === PREFS)?.args).toEqual({ token: "tok_1" });
    fireEvent.click(button);
    expect(screen.getByText("Ana Souza")).toBeInTheDocument();
    expect(screen.getByText("ana@mmlo.app")).toBeInTheDocument();
  });

  it("mostra a foto quando há photoUrl e atualiza em tempo real", async () => {
    const { rt, wrap } = setup();
    rt.values.set(PREFS, prefs());
    render(wrap(<UserMenu />));
    await screen.findByText("AS");
    act(() => rt.push(PREFS, prefs({ photoUrl: "https://cdn/ana.png", name: "Ana Nova" })));
    expect(await screen.findByRole("img", { name: "Ana Nova" })).toHaveAttribute(
      "src",
      "https://cdn/ana.png",
    );
  });

  it("troca tema, cor e nome pelas mutations com o token", async () => {
    const { rt, wrap } = setup();
    rt.values.set(PREFS, prefs());
    render(wrap(<UserMenu />));
    fireEvent.click(await screen.findByRole("button", { name: /menu do usuário/i }));
    fireEvent.change(screen.getByLabelText("Tema"), { target: { value: "light" } });
    fireEvent.change(screen.getByLabelText("Cor de destaque"), { target: { value: "#22d3ee" } });
    fireEvent.change(screen.getByLabelText("Nome"), { target: { value: "Ana S." } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar nome" }));
    await waitFor(() => expect(rt.callsTo("sdk/prefs:update")).toHaveLength(3));
    expect(rt.callsTo("sdk/prefs:update")).toEqual([
      { token: "tok_1", theme: "light" },
      { token: "tok_1", accentColor: "#22d3ee" },
      { token: "tok_1", name: "Ana S." },
    ]);
  });

  it("envia a foto: upload URL, POST do arquivo e setPhoto com o storageId", async () => {
    const { rt, wrap } = setup();
    rt.values.set(PREFS, prefs());
    rt.handlers["sdk/prefs:generatePhotoUploadUrl"] = () => "https://upload.convex/xyz";
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(JSON.stringify({ storageId: "st_1" }), { status: 200 }));
    render(wrap(<UserMenu />));
    fireEvent.click(await screen.findByRole("button", { name: /menu do usuário/i }));
    const file = new File([new Uint8Array(4)], "ana.png", { type: "image/png" });
    fireEvent.change(screen.getByLabelText("Foto"), { target: { files: [file] } });
    await waitFor(() =>
      expect(rt.callsTo("sdk/prefs:setPhoto")).toEqual([{ token: "tok_1", storageId: "st_1" }]),
    );
    expect(fetchMock).toHaveBeenCalledWith(
      "https://upload.convex/xyz",
      expect.objectContaining({ method: "POST", body: file }),
    );
  });

  it("modo off: sem controles de preferência, só identidade e sair", async () => {
    const { gk, rt, wrap } = setup();
    rt.values.set(PREFS, prefs({ mode: "off", theme: undefined, accentColor: undefined }));
    const logout = vi.spyOn(gk.raw, "logout");
    render(wrap(<UserMenu />));
    fireEvent.click(await screen.findByRole("button", { name: /menu do usuário/i }));
    expect(screen.queryByLabelText("Tema")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Foto")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Sair" }));
    expect(logout).toHaveBeenCalled();
  });

  it("aplica tema e cor de destaque no documento", async () => {
    const { rt, wrap } = setup();
    rt.values.set(PREFS, prefs({ theme: "light", accentColor: "#bef264" }));
    render(wrap(<UserMenu />));
    await waitFor(() =>
      expect(document.documentElement.getAttribute("data-gk-theme")).toBe("light"),
    );
    expect(document.documentElement.style.getPropertyValue("--gk-accent")).toBe("#bef264");
  });

  it("resubscreve quando o access token renova", async () => {
    const { gk, rt, wrap } = setup();
    rt.values.set(PREFS, prefs());
    render(wrap(<UserMenu />));
    await screen.findByText("AS");
    act(() => gk.setToken("tok_2"));
    // UserMenu e o aplicador de tema assinam as prefs: todos trocam para o token novo.
    await waitFor(() => {
      const tokens = [...rt.subs].filter((s) => s.name === PREFS).map((s) => s.args.token);
      expect(tokens.length).toBeGreaterThan(0);
      expect(new Set(tokens)).toEqual(new Set(["tok_2"]));
    });
    expect(screen.getByText("AS")).toBeInTheDocument();
  });

  it("sem sessão não renderiza nem assina", () => {
    const { rt, wrap } = setup(null);
    render(wrap(<UserMenu />));
    expect(screen.queryByRole("button", { name: /menu do usuário/i })).not.toBeInTheDocument();
    expect(rt.subs.size).toBe(0);
  });
});

const notifs = (unread: number) => ({
  unreadCount: unread,
  items: [
    {
      _id: "n1",
      title: "Manutenção",
      body: "Às 22h",
      createdAt: 1,
      isRead: false,
      link: "/avisos",
    },
    { _id: "n2", title: "Bem-vinda", body: "Oi", createdAt: 0, isRead: true },
  ],
});

describe("NotificationBell", () => {
  it("mostra o contador de não lidas e some com zero", async () => {
    const { rt, wrap } = setup();
    rt.values.set(NOTIFS, notifs(3));
    render(wrap(<NotificationBell />));
    expect(
      await screen.findByRole("button", { name: /notificações \(3 não lidas\)/i }),
    ).toBeInTheDocument();
    act(() => rt.push(NOTIFS, { ...notifs(0), items: [] }));
    expect(await screen.findByRole("button", { name: /^notificações$/i })).toBeInTheDocument();
    expect(screen.queryByTestId("gk-badge")).not.toBeInTheDocument();
  });

  it("abre a lista, marca uma como lida ao clicar e chama onNavigate com o link", async () => {
    const { rt, wrap } = setup();
    rt.values.set(NOTIFS, notifs(1));
    const onNavigate = vi.fn();
    render(wrap(<NotificationBell onNavigate={onNavigate} />));
    fireEvent.click(await screen.findByRole("button", { name: /notificações/i }));
    fireEvent.click(screen.getByText("Manutenção"));
    await waitFor(() =>
      expect(rt.callsTo("sdk/notifications:markRead")).toEqual([
        { token: "tok_1", notificationId: "n1" },
      ]),
    );
    expect(onNavigate).toHaveBeenCalledWith("/avisos");
  });

  it("marca todas como lidas", async () => {
    const { rt, wrap } = setup();
    rt.values.set(NOTIFS, notifs(1));
    render(wrap(<NotificationBell />));
    fireEvent.click(await screen.findByRole("button", { name: /notificações/i }));
    fireEvent.click(screen.getByRole("button", { name: "Marcar todas como lidas" }));
    await waitFor(() =>
      expect(rt.callsTo("sdk/notifications:markAllRead")).toEqual([{ token: "tok_1" }]),
    );
  });

  it("lista vazia mostra mensagem", async () => {
    const { rt, wrap } = setup();
    rt.values.set(NOTIFS, { unreadCount: 0, items: [] });
    render(wrap(<NotificationBell />));
    fireEvent.click(await screen.findByRole("button", { name: /notificações/i }));
    expect(screen.getByText("Nenhuma notificação.")).toBeInTheDocument();
  });
});

const news = [
  {
    _id: "a1",
    title: "Filtro por loja",
    description: "Agora dá para filtrar.",
    imageUrls: ["https://cdn/a1.png"],
    createdAt: 1,
  },
  {
    _id: "a2",
    title: "Modo escuro",
    description: "Novo tema.",
    imageUrls: [],
    createdAt: 2,
    link: "https://app/novo",
  },
];

describe("WhatsNew", () => {
  it("sem novidades não abre nada", async () => {
    const { rt, wrap } = setup();
    rt.values.set(NEWS, []);
    render(wrap(<WhatsNew />));
    await act(async () => {});
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("mostra em carrossel e marca cada uma como vista ao avançar e ao fechar", async () => {
    const { rt, wrap } = setup();
    rt.values.set(NEWS, news);
    render(wrap(<WhatsNew />));
    const dialog = await screen.findByRole("dialog", { name: /novidades/i });
    expect(dialog).toHaveTextContent("Filtro por loja");
    expect(screen.getByRole("img", { name: "Filtro por loja" })).toHaveAttribute(
      "src",
      "https://cdn/a1.png",
    );
    expect(dialog).toHaveTextContent("1 de 2");
    fireEvent.click(screen.getByRole("button", { name: "Próxima" }));
    await waitFor(() => expect(screen.getByRole("dialog")).toHaveTextContent("Modo escuro"));
    expect(screen.getByRole("link", { name: /saiba mais/i })).toHaveAttribute(
      "href",
      "https://app/novo",
    );
    fireEvent.click(screen.getByRole("button", { name: "Entendi" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(rt.callsTo("sdk/announcements:markRead")).toEqual([
      { token: "tok_1", announcementId: "a1" },
      { token: "tok_1", announcementId: "a2" },
    ]);
  });

  it("aparece quando chega novidade em tempo real", async () => {
    const { rt, wrap } = setup();
    rt.values.set(NEWS, []);
    render(wrap(<WhatsNew />));
    await act(async () => {});
    act(() => rt.push(NEWS, [news[1]]));
    expect(await screen.findByRole("dialog")).toHaveTextContent("Modo escuro");
  });
});

describe("useAnnouncementHistory", () => {
  function Historico() {
    const { items, markRead } = useAnnouncementHistory();
    if (!items) return <p>carregando</p>;
    return (
      <ul>
        {items.map((a) => (
          <li key={a._id}>
            {a.title} {a.isRead ? "lida" : "nova"}
            <button type="button" onClick={() => void markRead(a._id)}>
              marcar {a._id}
            </button>
          </li>
        ))}
      </ul>
    );
  }

  it("assina o histórico com o token e marca como vista", async () => {
    const { rt, wrap } = setup();
    rt.values.set("sdk/announcements:list", [
      { ...news[1], isRead: false },
      { ...news[0], isRead: true },
    ]);
    render(wrap(<Historico />));
    expect(await screen.findByText(/Modo escuro nova/)).toBeInTheDocument();
    expect(screen.getByText(/Filtro por loja lida/)).toBeInTheDocument();
    expect([...rt.subs].find((s) => s.name === "sdk/announcements:list")?.args).toEqual({
      token: "tok_1",
    });
    fireEvent.click(screen.getByRole("button", { name: "marcar a2" }));
    await waitFor(() =>
      expect(rt.callsTo("sdk/announcements:markRead")).toEqual([
        { token: "tok_1", announcementId: "a2" },
      ]),
    );
  });
});
