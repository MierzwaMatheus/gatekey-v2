import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it } from "vitest";
import { PrivacyPage } from "./PrivacyPage";

afterEach(cleanup);

describe("PrivacyPage", () => {
  it("explica os dados guardados, o login com Google e o contato", () => {
    render(
      <MemoryRouter>
        <PrivacyPage />
      </MemoryRouter>,
    );
    expect(screen.getByRole("heading", { name: "Política de Privacidade" })).toBeInTheDocument();
    expect(screen.getByText(/nome, e-mail e foto/i)).toBeInTheDocument();
    expect(screen.getByText(/não vendemos/i)).toBeInTheDocument();
    expect(screen.getByText(/Excluir minha conta/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "matheus@mmlo.app" })).toHaveAttribute(
      "href",
      "mailto:matheus@mmlo.app",
    );
  });
});
