import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { getFunctionName, type FunctionReference } from "convex/server";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DeleteAccountSection } from "./DeleteAccountSection";

const calls: { name: string; args: unknown }[] = [];
let confirmResult: unknown = { status: "deleted" };
const mockSignOut = vi.fn(async () => {});

vi.mock("convex/react", () => ({
  useAction: (ref: FunctionReference<"action">) => async (args: unknown) => {
    calls.push({ name: getFunctionName(ref), args });
    return null;
  },
  useMutation: (ref: FunctionReference<"mutation">) => async (args: unknown) => {
    calls.push({ name: getFunctionName(ref), args });
    return confirmResult;
  },
}));

vi.mock("@convex-dev/auth/react", () => ({
  useAuthActions: () => ({ signOut: mockSignOut }),
}));

afterEach(() => {
  cleanup();
  calls.length = 0;
  confirmResult = { status: "deleted" };
  vi.clearAllMocks();
});

function renderSection() {
  render(
    <MemoryRouter initialEntries={["/conta"]}>
      <Routes>
        <Route path="/conta" element={<DeleteAccountSection />} />
        <Route path="/login" element={<p>tela de login</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("DeleteAccountSection (/conta)", () => {
  it("pede o e-mail, manda o código e exclui a conta", async () => {
    renderSection();
    fireEvent.click(screen.getByRole("button", { name: "Excluir minha conta" }));
    fireEvent.change(screen.getByLabelText("E-mail da conta"), {
      target: { value: "ana@mmlo.app" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Enviar código" }));
    await waitFor(() =>
      expect(calls).toContainEqual({
        name: "account/deletion:requestCode",
        args: { email: "ana@mmlo.app" },
      }),
    );

    fireEvent.change(await screen.findByLabelText("Código do e-mail"), {
      target: { value: "123456" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Excluir conta para sempre" }));
    await waitFor(() =>
      expect(calls).toContainEqual({
        name: "account/deletion:confirm",
        args: { code: "123456" },
      }),
    );
    expect(await screen.findByText("tela de login")).toBeInTheDocument();
    expect(mockSignOut).toHaveBeenCalled();
  });

  it("código errado mostra as tentativas que sobram", async () => {
    confirmResult = { status: "invalid", attemptsLeft: 3 };
    renderSection();
    fireEvent.click(screen.getByRole("button", { name: "Excluir minha conta" }));
    fireEvent.change(screen.getByLabelText("E-mail da conta"), {
      target: { value: "ana@mmlo.app" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Enviar código" }));
    fireEvent.change(await screen.findByLabelText("Código do e-mail"), {
      target: { value: "000000" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Excluir conta para sempre" }));
    expect(await screen.findByText(/Código errado\. Restam 3 tentativas\./)).toBeInTheDocument();
  });
});
