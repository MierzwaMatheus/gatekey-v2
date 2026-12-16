import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { getFunctionName, type FunctionReference } from "convex/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GoogleSection } from "./GoogleSection";

const mutationCalls: string[] = [];
let status: unknown = undefined;
const mockSignIn = vi.fn();

vi.mock("convex/react", () => ({
  useQuery: (ref: FunctionReference<"query">, args: unknown) => {
    if (args === "skip") return undefined;
    return getFunctionName(ref) === "account/google:status" ? status : undefined;
  },
  useMutation: (ref: FunctionReference<"mutation">) => async () => {
    mutationCalls.push(getFunctionName(ref));
    return null;
  },
}));

vi.mock("@convex-dev/auth/methods/google/react", () => ({
  useSignInWithGoogle: () => ({ signIn: mockSignIn }),
}));

afterEach(() => {
  cleanup();
  mutationCalls.length = 0;
  status = undefined;
  vi.clearAllMocks();
});

describe("GoogleSection (/conta)", () => {
  it("conectado com outro método: mostra o e-mail e desconecta", async () => {
    status = { connected: true, email: "ana@gmail.com", canDisconnect: true };
    render(<GoogleSection enabled />);
    expect(screen.getByText("ana@gmail.com")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Desconectar" }));
    await waitFor(() => expect(mutationCalls).toContain("account/google:disconnect"));
  });

  it("só com Google: não deixa desconectar e explica por quê", () => {
    status = { connected: true, email: "ana@gmail.com", canDisconnect: false };
    render(<GoogleSection enabled />);
    expect(screen.getByRole("button", { name: "Desconectar" })).toBeDisabled();
    expect(screen.getByText(/único jeito de entrar/i)).toBeInTheDocument();
  });

  it("não conectado: libera o vínculo e vai ao Google", async () => {
    status = { connected: false, email: null, canDisconnect: false };
    mockSignIn.mockResolvedValueOnce({ status: "redirect", redirect: new URL("https://g") });
    render(<GoogleSection enabled />);
    fireEvent.click(screen.getByRole("button", { name: "Conectar" }));
    await waitFor(() => expect(mockSignIn).toHaveBeenCalledTimes(1));
    expect(mutationCalls).toEqual(["account/google:allowConnect"]);
  });
});
