import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { ConvexError } from "convex/values";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { takeLoginNotice } from "../lib/loginNotice";
import { SessionBoundary } from "./SessionBoundary";

let error: Error | null = null;
function Panel() {
  if (error) throw error;
  return <p>Painel</p>;
}
const tree = () => (
  <MemoryRouter initialEntries={["/admin"]}>
    <SessionBoundary>
      <Routes>
        <Route path="/admin" element={<Panel />} />
        <Route path="/login" element={<p>Login</p>} />
      </Routes>
    </SessionBoundary>
  </MemoryRouter>
);

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  cleanup();
  error = null;
  sessionStorage.clear();
  vi.restoreAllMocks();
});

it("volta ao login quando a sessão acaba com a tela aberta", async () => {
  const view = render(tree());
  expect(screen.getByText("Painel")).toBeInTheDocument();
  error = new ConvexError({ code: "UNAUTHENTICATED", message: "x" });
  view.rerender(tree());
  expect(await screen.findByText("Login")).toBeInTheDocument();
  expect(takeLoginNotice()).toBe("Sua sessão terminou. Entre de novo.");
});

it("não esconde outros erros", () => {
  error = new Error("outro");
  expect(() => render(tree())).toThrow("outro");
});
