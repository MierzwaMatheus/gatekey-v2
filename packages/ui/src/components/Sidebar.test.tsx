import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Sidebar } from "./Sidebar";

afterEach(cleanup);

describe("Sidebar", () => {
  const navItems = [
    { id: "tenants", label: "Tenants", href: "#tenants", active: true },
    { id: "clients", label: "Clients", href: "#clients" },
    { id: "users", label: "Usuários", href: "#users" },
  ];

  it("renderiza lockup-horizontal color no topo, avatar do usuário e rodapé 'desenvolvido por' + logo mmlo", () => {
    const { container } = render(
      <Sidebar
        navItems={navItems}
        user={{ name: "Matheus", email: "matheus@mmlo.app" }}
        mmloLogoSrc="/mmlo.svg"
      />,
    );

    const asideLogo = container.querySelector(
      "aside img[data-variant='lockup-horizontal'][data-tone='color']",
    );
    expect(asideLogo).toBeInTheDocument();

    expect(screen.getByText("Matheus")).toBeInTheDocument();
    expect(screen.getByText("matheus@mmlo.app")).toBeInTheDocument();
    expect(screen.getByText("M")).toBeInTheDocument();
    expect(screen.getByText(/desenvolvido por/i)).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "mmlo" })).toHaveAttribute("src", "/mmlo.svg");
    expect(container.querySelector("aside")).toBeInTheDocument();
  });

  it("marca item ativo com aria-current='page' e dispara onNavigate ao clicar", () => {
    const onNavigate = vi.fn();
    render(<Sidebar navItems={navItems} user={{ name: "Matheus" }} onNavigate={onNavigate} />);

    const tenantsLink = screen.getByRole("link", { name: "Tenants" });
    expect(tenantsLink).toHaveAttribute("aria-current", "page");

    const clientsLink = screen.getByRole("link", { name: "Clients" });
    expect(clientsLink).not.toHaveAttribute("aria-current");

    fireEvent.click(clientsLink);
    expect(onNavigate).toHaveBeenCalledWith(expect.objectContaining({ id: "clients" }));
  });

  it("permite abrir e fechar o menu mobile pelo botão de toggle", () => {
    render(<Sidebar navItems={navItems} user={{ name: "Matheus" }} />);

    const toggle = screen.getByRole("button", { name: /abrir menu/i });
    expect(toggle).toHaveAttribute("aria-expanded", "false");

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
  });

  it("no desktop fica presa na altura da tela, e só o menu rola", () => {
    const { container } = render(<Sidebar navItems={navItems} user={{ name: "Matheus" }} />);
    const aside = container.querySelector("aside")!;
    expect(aside.className).toMatch(/lg:sticky/);
    expect(aside.className).toMatch(/lg:h-screen/);
    expect(aside.className).not.toMatch(/lg:static/);
    expect(screen.getByRole("navigation", { name: "Navegação principal" }).className).toMatch(
      /overflow-y-auto/,
    );
  });
});
