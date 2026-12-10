import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { AuthShell } from "./AuthShell";

afterEach(cleanup);

describe("AuthShell", () => {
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
});
