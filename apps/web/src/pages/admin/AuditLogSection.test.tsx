import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { getFunctionName, type FunctionReference } from "convex/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Id } from "../../lib/convexApi";
import { AuditLogSection } from "./AuditLogSection";
import { describeAudit } from "./auditText";

const TENANT_ID = "tenant_1" as Id<"tenants">;

vi.mock("./AdminContext", () => ({
  useAdminContext: () => ({ selectedTenantId: TENANT_ID }),
}));
vi.mock("./ClientSelector", () => ({
  useTenantClients: () => ({ clients: [] }),
}));

let queryResolver: (name: string, args: unknown) => unknown = () => undefined;
vi.mock("convex/react", () => ({
  useQuery: (ref: FunctionReference<"query">, args: unknown) =>
    args === "skip" ? undefined : queryResolver(getFunctionName(ref), args),
}));

afterEach(() => {
  cleanup();
  queryResolver = () => undefined;
});

const base = {
  _id: "log_1",
  _creationTime: 1,
  at: 1_700_000_000_000,
  actor: { type: "user", userId: "jn719xabc" },
  action: "user.suspended",
  target: { type: "user", id: "jn75h6def" },
  clientId: "jn7client",
  details: { reason: "teste" },
  labels: {
    actor: { kind: "user", label: "Ana Ribeiro", email: "ana@x.com" },
    target: { type: "user", label: "Bruno Costa", email: "bruno@x.com" },
    subject: null,
    client: { name: "MY·SHORT", publicId: "myshort" },
    tenant: { name: "mmlo", slug: "mmlo" },
    profile: null,
  },
};

describe("describeAudit", () => {
  it("monta a frase de suspensão", () => {
    expect(describeAudit(base as never)).toBe(
      "Ana Ribeiro suspendeu o acesso de Bruno Costa ao MY·SHORT",
    );
  });

  it("concessão cita pessoa, app e perfil", () => {
    const e = {
      ...base,
      action: "grant.created",
      target: { type: "grant", id: "g1" },
      labels: {
        ...base.labels,
        target: null,
        subject: { label: "Carla", email: null },
        profile: "leitor",
      },
    };
    expect(describeAudit(e as never)).toBe(
      "Ana Ribeiro deu acesso a Carla no MY·SHORT (perfil leitor)",
    );
  });

  it("ação desconhecida cai num texto genérico com o código", () => {
    expect(describeAudit({ ...base, action: "foo.bar" } as never)).toBe(
      "Ana Ribeiro fez a ação foo.bar",
    );
  });
});

describe("AuditLogSection", () => {
  it("mostra a frase, esconde os ids num detalhe recolhido e filtra por ação legível", () => {
    queryResolver = () => ({
      page: [base],
      isDone: true,
      continueCursor: "",
    });
    render(<AuditLogSection />);

    expect(
      screen.getByText("Ana Ribeiro suspendeu o acesso de Bruno Costa ao MY·SHORT"),
    ).toBeInTheDocument();
    const details = screen.getByText(/ver detalhes/i).closest("details")!;
    expect(details).not.toHaveAttribute("open");
    expect(details).toHaveTextContent("user.suspended");
    expect(details).toHaveTextContent("jn75h6def");

    const select = screen.getByLabelText(/^ação$/i) as HTMLSelectElement;
    expect(screen.getByRole("option", { name: "Acesso suspenso" })).toBeInTheDocument();
    fireEvent.change(select, { target: { value: "user.suspended" } });
    expect(select.value).toBe("user.suspended");
  });
});
