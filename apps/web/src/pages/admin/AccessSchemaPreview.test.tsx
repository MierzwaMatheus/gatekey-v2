import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { getFunctionName, type FunctionReference } from "convex/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Id } from "../../lib/convexApi";
import { GUIDE_EXAMPLE_SCHEMA } from "./accessSchemaBuilder";
import { AccessSchemaPreview } from "./AccessSchemaPreview";

const TENANT_ID = "tenant_1" as Id<"tenants">;

vi.mock("convex/react", () => ({
  useQuery: (ref: FunctionReference<"query">, args: { type?: string } | "skip") => {
    if (args === "skip") return undefined;
    if (getFunctionName(ref) === "admin/entities:listByType") {
      if (args.type === "regional") {
        return [{ _id: "ent_reg_1", name: "Sul", externalId: "reg-sul", type: "regional" }];
      }
      if (args.type === "loja") {
        return [
          {
            _id: "ent_loja_1",
            name: "Loja Centro",
            externalId: "loja-01",
            type: "loja",
            parentId: "ent_reg_1",
          },
        ];
      }
    }
    return [];
  },
}));

afterEach(() => {
  cleanup();
});

describe("AccessSchemaPreview", () => {
  it("simula concessão de acesso e atualiza o preview do Token JWT em tempo real", () => {
    render(
      <AccessSchemaPreview
        tenantId={TENANT_ID}
        clientId="portal-vendas"
        mappers={[
          {
            kind: "fixedClaim",
            claim: "app_tag",
            value: "vendas",
            targets: ["access_token"],
          },
        ]}
        draft={GUIDE_EXAMPLE_SCHEMA}
      />,
    );

    expect(screen.getByText(/acesso por entidade/i)).toBeInTheDocument();

    // Escolhe o perfil "gerente" e marca um modificador com requires ("approve" puxa "export")
    fireEvent.change(screen.getByLabelText(/perfil \(simulação\)/i), {
      target: { value: "gerente" },
    });

    const approveCheckbox = screen.getByLabelText(/aprovar solicitações/i);
    fireEvent.click(approveCheckbox);
    expect(screen.getByLabelText(/exportar relatórios/i)).toBeChecked();

    // Troca para a aba Token JWT e confere o JSON gerado com mapper
    fireEvent.click(screen.getByRole("tab", { name: /token jwt/i }));
    const pre = screen.getByTestId("jwt-preview-json");
    expect(pre.textContent).toContain('"gerente"');
    expect(pre.textContent).toContain('"approve"');
    expect(pre.textContent).toContain('"export"');
    expect(pre.textContent).toContain('"app_tag": "vendas"');
  });
});
