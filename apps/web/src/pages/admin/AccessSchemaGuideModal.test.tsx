import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AccessSchemaGuideModal } from "./AccessSchemaGuideModal";

afterEach(() => {
  cleanup();
});

describe("AccessSchemaGuideModal", () => {
  it("exibe diagrama de conexão, blocos, formatos e carrega exemplo interativo", () => {
    const onOpenChange = vi.fn();
    const onLoadExample = vi.fn();

    render(
      <AccessSchemaGuideModal
        open={true}
        onOpenChange={onOpenChange}
        onLoadExample={onLoadExample}
      />,
    );

    expect(
      screen.getByRole("heading", { name: /como funcionam as regras de acesso/i }),
    ).toBeInTheDocument();
    expect(screen.getAllByText(/entidades/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/dimensões/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/perfis/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/token jwt/i).length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole("button", { name: /carregar exemplo interativo/i }));
    expect(onLoadExample).toHaveBeenCalledTimes(1);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
