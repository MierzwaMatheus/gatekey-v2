import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { getFunctionName, type FunctionReference } from "convex/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ProfileSection } from "./ProfileSection";

const mutationCalls: { name: string; args: unknown }[] = [];
const mutationResults: Record<string, unknown> = {};
let prefs: unknown = undefined;

vi.mock("convex/react", () => ({
  useQuery: (ref: FunctionReference<"query">, args: unknown) => {
    if (args === "skip") return undefined;
    return getFunctionName(ref) === "account/prefs:get" ? prefs : undefined;
  },
  useMutation: (ref: FunctionReference<"mutation">) => async (args: unknown) => {
    const name = getFunctionName(ref);
    mutationCalls.push({ name, args });
    return mutationResults[name];
  },
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  mutationCalls.length = 0;
  prefs = undefined;
});

const calls = (name: string) => mutationCalls.filter((c) => c.name === name).map((c) => c.args);

describe("ProfileSection (/conta: nome, foto, tema e cor)", () => {
  it("mostra as preferências atuais", () => {
    prefs = {
      mode: "shared",
      name: "Ana",
      email: "ana@mmlo.app",
      photoUrl: "https://cdn/ana.png",
      theme: "dark",
      accentColor: "#22d3ee",
    };
    render(<ProfileSection enabled />);
    expect(screen.getByLabelText("Nome")).toHaveValue("Ana");
    expect(screen.getByLabelText("Tema")).toHaveValue("dark");
    expect(screen.getByLabelText("Cor de destaque")).toHaveValue("#22d3ee");
    expect(screen.getByRole("img", { name: "Foto de Ana" })).toHaveAttribute(
      "src",
      "https://cdn/ana.png",
    );
  });

  it("salva nome, tema e cor numa só chamada", async () => {
    prefs = { mode: "shared", photoUrl: null };
    render(<ProfileSection enabled />);
    fireEvent.change(screen.getByLabelText("Nome"), { target: { value: "Ana Souza" } });
    fireEvent.change(screen.getByLabelText("Tema"), { target: { value: "light" } });
    fireEvent.change(screen.getByLabelText("Cor de destaque"), { target: { value: "#bef264" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar perfil" }));
    await waitFor(() =>
      expect(calls("account/prefs:update")).toEqual([
        { name: "Ana Souza", theme: "light", accentColor: "#bef264" },
      ]),
    );
    expect(await screen.findByText("Perfil salvo.")).toBeInTheDocument();
  });

  it("nome vazio limpa o nome", async () => {
    prefs = { mode: "shared", name: "Ana", photoUrl: null };
    render(<ProfileSection enabled />);
    fireEvent.change(screen.getByLabelText("Nome"), { target: { value: "  " } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar perfil" }));
    await waitFor(() =>
      expect(calls("account/prefs:update")).toEqual([
        { name: null, theme: null, accentColor: null },
      ]),
    );
  });

  it("envia a foto pelo upload URL e remove", async () => {
    prefs = { mode: "shared", name: "Ana", photoUrl: "https://cdn/ana.png" };
    mutationResults["account/prefs:generatePhotoUploadUrl"] = "https://upload/x";
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ storageId: "st_9" }), { status: 200 }),
    );
    render(<ProfileSection enabled />);
    const file = new File([new Uint8Array(2)], "a.png", { type: "image/png" });
    fireEvent.change(screen.getByLabelText("Trocar foto"), { target: { files: [file] } });
    await waitFor(() =>
      expect(calls("account/prefs:setPhoto")).toEqual([{ storageId: "st_9" }]),
    );
    fireEvent.click(screen.getByRole("button", { name: "Remover foto" }));
    await waitFor(() => expect(calls("account/prefs:removePhoto")).toHaveLength(1));
  });
});
