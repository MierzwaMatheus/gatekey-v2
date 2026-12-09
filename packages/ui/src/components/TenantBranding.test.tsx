import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { GateKeyLogo, MmloLogo } from "./BrandLogo";
import { TenantBrandSlot } from "./TenantBranding";

afterEach(cleanup);

describe("BrandLogo", () => {
  it("renderiza placeholder SVG quando src não é informado", () => {
    const { container } = render(<GateKeyLogo />);
    expect(container.querySelector("svg")).toBeInTheDocument();
    expect(container.querySelector("img")).not.toBeInTheDocument();

    const { container: mmloContainer } = render(<MmloLogo />);
    expect(mmloContainer.querySelector("svg")).toBeInTheDocument();
  });

  it("renderiza <img> com o src informado", () => {
    render(<GateKeyLogo src="/gatekey.svg" alt="GateKey Custom" />);
    const img = screen.getByRole("img", { name: "GateKey Custom" });
    expect(img).toHaveAttribute("src", "/gatekey.svg");

    render(<MmloLogo src="/mmlo.svg" alt="mmlo" />);
    const mmloImg = screen.getByRole("img", { name: "mmlo" });
    expect(mmloImg).toHaveAttribute("src", "/mmlo.svg");
  });
});

describe("TenantBrandSlot", () => {
  it("mostra identidade padrão do GateKey sem selo 'protegido por GateKey' quando não há marca própria", () => {
    render(<TenantBrandSlot />);
    expect(screen.getByText("GateKey")).toBeInTheDocument();
    expect(screen.queryByText(/protegido por GateKey/i)).not.toBeInTheDocument();
  });

  it("mostra nome, logo e 'protegido por GateKey' quando tenant tem marca própria", () => {
    const { container } = render(
      <TenantBrandSlot
        tenant={{
          name: "Tucano",
          logoSrc: "/tucano-logo.svg",
          color: "#22D3EE",
        }}
      />,
    );

    expect(screen.getByText("Tucano")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Tucano" })).toHaveAttribute("src", "/tucano-logo.svg");
    expect(screen.getByText(/protegido por GateKey/i)).toBeInTheDocument();

    const slot = container.querySelector("[data-tenant-brand='custom']");
    expect(slot).toHaveStyle({ "--gk-brand-color": "#22D3EE" });
  });

  it("usa placeholder SVG quando tenant tem marca própria mas ainda sem logoSrc", () => {
    const { container } = render(
      <TenantBrandSlot
        tenant={{
          name: "MY·SHORT",
          isCustomBrand: true,
        }}
      />,
    );

    expect(screen.getByText("MY·SHORT")).toBeInTheDocument();
    expect(screen.getByText(/protegido por GateKey/i)).toBeInTheDocument();
    expect(container.querySelector("svg")).toBeInTheDocument();
  });
});
