import { ConvexError } from "convex/values";
import { describe, expect, it } from "vitest";
import { parseConvexError } from "../../lib/mfaHelpers";
import { formatError } from "./adminUtils";

describe("formatError (toasts do painel)", () => {
  it("passa pelo mapa central", () => {
    expect(formatError(new ConvexError({ code: "SLUG_TAKEN", message: "Já existe tenant." }))).toBe(
      "Já existe um tenant com este endereço (slug). Escolha outro.",
    );
  });

  it("não vaza código nem JSON", () => {
    expect(formatError(new ConvexError({ code: "NAO_MAPEADO" }))).not.toContain("NAO_MAPEADO");
    expect(formatError(new Error('{"code":"FORBIDDEN"}'))).toBe(
      "Você não tem permissão para fazer isso.",
    );
  });
});

describe("parseConvexError", () => {
  it("não devolve 'Erro: CODIGO' quando falta a mensagem", () => {
    expect(parseConvexError(new ConvexError({ code: "LAST_SUPER_ADMIN" })).message).toContain(
      "super admin",
    );
  });
});
