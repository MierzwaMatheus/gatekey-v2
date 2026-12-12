import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ClientLoginPageFields,
  buildBrandingPayload,
  buildLoginPagePayload,
  emptyLoginPageDraft,
  toLoginPageDraft,
} from "./ClientLoginPageFields";

afterEach(cleanup);

describe("ClientLoginPageFields", () => {
  it("converte draft vazio para undefined/null e monta payloads estruturado + livre", () => {
    const empty = emptyLoginPageDraft();
    expect(buildBrandingPayload(empty)).toBeUndefined();
    expect(buildLoginPagePayload(empty, false)).toBeUndefined();
    expect(buildLoginPagePayload(empty, true)).toBeNull();

    const loaded = toLoginPageDraft(
      {
        displayName: "Ramirez Oficina",
        logoUrl: "https://ramirez.test/logo.svg",
        primaryColor: "#550910",
      },
      {
        layout: "split",
        theme: "light",
        panelBg: "#550910",
        panelFg: "#f9f1dd",
        panelAccent: "#d2a350",
        tagline: "Mecânica e restauração",
        showGateKeyBadge: false,
        showMmloFooter: false,
        customCss: '[data-gk-auth="panel"] { padding: 3rem; }',
        customFooterHtml: "<p>Oficina Ramirez</p>",
      },
    );

    expect(buildBrandingPayload(loaded)).toEqual({
      displayName: "Ramirez Oficina",
      logoUrl: "https://ramirez.test/logo.svg",
      primaryColor: "#550910",
    });
    expect(buildLoginPagePayload(loaded, true)).toEqual({
      layout: "split",
      theme: "light",
      panelBg: "#550910",
      panelFg: "#f9f1dd",
      panelAccent: "#d2a350",
      tagline: "Mecânica e restauração",
      showGateKeyBadge: false,
      showMmloFooter: false,
      customCss: '[data-gk-auth="panel"] { padding: 3rem; }',
      customFooterHtml: "<p>Oficina Ramirez</p>",
    });
  });

  it("renderiza campos estruturados, controles de selo e área livre de CSS/HTML", () => {
    const onChange = vi.fn();
    render(<ClientLoginPageFields value={emptyLoginPageDraft()} onChange={onChange} defaultOpen />);

    expect(screen.getByLabelText(/layout/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/tema/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/css customizado/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/html do painel lateral/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/exibir selo "protegido por gatekey"/i)).toBeChecked();
    expect(screen.getByLabelText(/exibir rodapé "desenvolvido por mmlo"/i)).toBeChecked();

    fireEvent.change(screen.getByLabelText(/layout/i), { target: { value: "split" } });
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ layout: "split" }));
  });
});
