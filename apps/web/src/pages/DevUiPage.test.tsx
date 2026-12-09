import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { DevUiPage } from "./DevUiPage";

afterEach(cleanup);

describe("DevUiPage", () => {
  it("renderiza a vitrine /dev/ui com tokens, componentes e shells", () => {
    render(<DevUiPage />);
    expect(screen.getByText(/packages\/ui · neon cyberpunk/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Primary" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Abrir Dialog" })).toBeInTheDocument();
    expect(screen.getByText("Tucano")).toBeInTheDocument();
  });
});
