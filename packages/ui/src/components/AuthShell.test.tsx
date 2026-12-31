import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { AuthShell, type AuthLoginPageConfig } from "./AuthShell";
import { TenantLogo } from "./BrandLogo";

afterEach(cleanup);

describe("AuthShell", () => {
  it("a inicial do app é branca em qualquer tema, porque o quadrado é sempre escuro", () => {
    const { container } = render(<TenantLogo name="Oficina" />);
    expect(container.querySelector("text")).toHaveAttribute("fill", "#ffffff");
  });

  it("cores dos botões: automáticas pela marca, e as do app quando definidas", () => {
    const vars = (loginPage: AuthLoginPageConfig, color?: string) => {
      const { container } = render(
        <AuthShell loginPage={loginPage} tenant={color ? { name: "App", color } : undefined}>
          x
        </AuthShell>,
      );
      const style = (container.firstElementChild as HTMLElement).style;
      cleanup();
      return ["btn-fg", "btn2-fg", "btn2-border"].map((n) =>
        style.getPropertyValue(`--gk-auth-${n}`),
      );
    };
    expect(vars({ theme: "system", accentColor: "#550910" })[0]).toBe("#ffffff");
    expect(vars({ theme: "light" }, "#facc15")[0]).toBe("#0a0a0a");
    expect(vars({ theme: "light" })[2]).toContain("--gk-fg");
    // Tela do GateKey: continua como sempre foi.
    expect(vars({})).toEqual(["#0a0a0a", "", ""]);
    expect(vars({}, "#550910")[2]).toContain("--gk-fg");
    expect(
      vars({
        accentColor: "#550910",
        buttonFg: "#d2a350",
        secondaryButtonFg: "#eeeeee",
        secondaryButtonBorder: "#cccccc",
      }),
    ).toEqual(["#d2a350", "#eeeeee", "#cccccc"]);
  });

  it("renderiza lockup-stacked color do GateKey, título e rodapé discreto 'desenvolvido por'", () => {
    render(
      <AuthShell title="entrar" mmloLogoSrc="/mmlo.svg">
        <p>formulário</p>
      </AuthShell>,
    );

    const logo = screen.getByRole("img", { name: "GateKey" });
    expect(logo).toHaveAttribute("data-variant", "lockup-stacked");
    expect(logo).toHaveAttribute("data-tone", "color");
    expect(screen.getByText("entrar")).toBeInTheDocument();
    expect(screen.getByText("formulário")).toBeInTheDocument();
    expect(screen.getByText(/desenvolvido por/i)).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "mmlo" })).toHaveAttribute("src", "/mmlo.svg");
    expect(screen.queryByText(/protegido por GateKey/i)).not.toBeInTheDocument();
  });

  it("mostra 'protegido por GateKey' quando tenant tem marca própria", () => {
    render(
      <AuthShell title="entrar" tenant={{ name: "Tucano", color: "#22D3EE" }}>
        <p>formulário</p>
      </AuthShell>,
    );

    expect(screen.getByText("Tucano")).toBeInTheDocument();
    expect(screen.getByText(/protegido por GateKey/i)).toBeInTheDocument();
  });

  it("renderiza layout split com painel, slogan, tema claro e ocultação configurável de selos", () => {
    const { container } = render(
      <AuthShell
        title="Entrar"
        subtitle="Gestão de ordens de serviço"
        tenant={{ name: "Ramirez Oficina", color: "#550910", isCustomBrand: true }}
        loginPage={{
          layout: "split",
          theme: "light",
          panelBg: "#550910",
          panelFg: "#f9f1dd",
          panelAccent: "#d2a350",
          panelLogoUrl: "https://ramirez.test/placa-marfim.svg",
          tagline: "Mecânica, revisão e restauração para carros importados e clássicos.",
          showGateKeyBadge: false,
          showMmloFooter: false,
          customCss: '[data-gk-auth="panel"] { letter-spacing: 0.02em; }',
          customFooterHtml: '<p class="ramirez-foot">Oficina Ramirez</p>',
        }}
      >
        <p>formulário</p>
      </AuthShell>,
    );

    const root = container.querySelector('[data-gk-auth="root"]');
    expect(root).toHaveAttribute("data-gk-auth-layout", "split");
    expect(root).toHaveAttribute("data-gk-auth-theme", "light");
    expect(container.querySelector('[data-gk-auth="panel"]')).toBeInTheDocument();
    expect(
      screen.getByText("Mecânica, revisão e restauração para carros importados e clássicos."),
    ).toBeInTheDocument();
    expect(screen.getByText("Oficina Ramirez")).toBeInTheDocument();
    expect(screen.queryByText(/protegido por GateKey/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/desenvolvido por/i)).not.toBeInTheDocument();
    expect(container.querySelector("style")?.textContent).toContain("letter-spacing: 0.02em");
  });

  it("permite customPanelHtml no modo livre sem executar scripts", () => {
    const { container } = render(
      <AuthShell
        title="Entrar"
        loginPage={{
          layout: "split",
          customPanelHtml:
            '<div class="meu-painel"><h3>Bem-vindo</h3><script>alert(1)</script></div>',
        }}
      >
        <p>formulário</p>
      </AuthShell>,
    );

    expect(screen.getByText("Bem-vindo")).toBeInTheDocument();
    expect(container.querySelector("script")).not.toBeInTheDocument();
  });
});
