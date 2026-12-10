import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "./Dialog";

afterEach(cleanup);

describe("Dialog", () => {
  it("renderiza centralizado com fixed e rolagem interna para conteúdos longos", () => {
    render(
      <Dialog open>
        <DialogContent>
          <DialogTitle>Criar tenant</DialogTitle>
          <DialogDescription>Preencha os dados do tenant.</DialogDescription>
          <div>Conteúdo</div>
        </DialogContent>
      </Dialog>,
    );

    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveClass(
      "fixed",
      "top-1/2",
      "left-1/2",
      "-translate-x-1/2",
      "-translate-y-1/2",
    );
    expect(dialog.className).toMatch(/max-h-\[/);
    expect(dialog).toHaveClass("overflow-y-auto");
  });
});
