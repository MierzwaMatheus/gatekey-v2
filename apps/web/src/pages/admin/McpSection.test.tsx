import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { getFunctionName, type FunctionReference } from "convex/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { McpSection } from "./McpSection";

const mockRevoke = vi.fn();
const mockCreateKey = vi.fn();
let connections: unknown = [];

vi.mock("convex/react", () => ({
  useQuery: (ref: FunctionReference<"query">) =>
    getFunctionName(ref) === "mcp:listConnections" ? connections : undefined,
  useMutation: () => mockRevoke,
  useAction: () => mockCreateKey,
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  connections = [];
});

const MCP_URL = "https://exemplo-123.convex.site/mcp";

describe("McpSection (Agentes MCP)", () => {
  it("mostra o endereço do MCP e como conectar no Claude Code e no Claude.ai", () => {
    render(<McpSection mcpUrl={MCP_URL} />);
    expect(screen.getAllByText(MCP_URL).length).toBeGreaterThan(0);
    expect(
      screen.getByText(`claude mcp add --transport http gatekey ${MCP_URL}`),
    ).toBeInTheDocument();
    expect(screen.getByText(/conectores/i)).toBeInTheDocument();
  });

  it("lista agentes conectados e desconecta", async () => {
    connections = [
      {
        id: "g1",
        kind: "oauth",
        name: "Agente do notebook",
        clientId: "c1",
        scopes: ["admin:read", "admin:write"],
        createdAt: 1,
        lastUsedAt: 2,
      },
    ];
    render(<McpSection mcpUrl={MCP_URL} />);
    expect(screen.getByText("Agente do notebook")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /desconectar/i }));
    await waitFor(() => expect(mockRevoke).toHaveBeenCalledWith({ id: "g1" }));
  });

  it("gera chave de API e mostra uma única vez com o comando pronto", async () => {
    mockCreateKey.mockResolvedValueOnce({ id: "k1", apiKey: "mcp_key_abc", url: MCP_URL });
    render(<McpSection mcpUrl={MCP_URL} />);
    fireEvent.change(screen.getByLabelText(/nome da chave/i), { target: { value: "notebook" } });
    fireEvent.click(screen.getByRole("button", { name: /gerar chave/i }));
    await waitFor(() => expect(mockCreateKey).toHaveBeenCalledWith({ name: "notebook" }));
    expect(await screen.findByText(/mcp_key_abc/)).toBeInTheDocument();
  });
});
