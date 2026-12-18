import { ConvexError } from "convex/values";
import { describe, expect, it } from "vitest";
import { describeAccessDenied, describeOidcError, friendlyError } from "./friendlyErrors";

describe("friendlyError", () => {
  it("usa o mapa central pelo código e guarda o código no detalhe", () => {
    const r = friendlyError(new ConvexError({ code: "LAST_SUPER_ADMIN", message: "x" }));
    expect(r.message).toBe(
      "O GateKey precisa de pelo menos um super admin. Indique outro super admin antes.",
    );
    expect(r.code).toBe("LAST_SUPER_ADMIN");
  });

  it("mantém a mensagem específica do servidor em códigos de validação", () => {
    const r = friendlyError(
      new ConvexError({ code: "INVALID_SLUG", message: "Slug: só minúsculas." }),
    );
    expect(r.message).toBe("Slug: só minúsculas.");
    expect(r.code).toBe("INVALID_SLUG");
  });

  it("nunca mostra JSON cru nem 'Erro: CODIGO'", () => {
    const raw = new Error('{"code":"FORBIDDEN","message":"x"}');
    expect(friendlyError(raw).message).not.toContain("{");
    expect(friendlyError(new ConvexError({ code: "ZZZ_DESCONHECIDO" })).message).not.toContain(
      "ZZZ",
    );
  });

  it("erro de servidor não tratado vira texto simples", () => {
    const r = friendlyError(new Error("[CONVEX M(x:y)] [Request ID: abc] Server Error"));
    expect(r.message).toBe("Algo deu errado do nosso lado. Tente de novo em instantes.");
  });

  it("RATE_LIMITED usa o tempo de espera", () => {
    const r = friendlyError(new ConvexError({ code: "RATE_LIMITED", retryAfter: 30 }));
    expect(r.message).toBe("Muitas tentativas. Tente de novo em 30s.");
  });

  it("usa o nome do app quando disponível", () => {
    const r = friendlyError(new ConvexError({ code: "USER_BLOCKED" }), { appName: "MY·SHORT" });
    expect(r.message).toBe("Seu acesso ao MY·SHORT está suspenso. Fale com quem administra o app.");
  });

  it("aceita fallback para erros desconhecidos", () => {
    expect(friendlyError("x", { fallback: "Não deu." }).message).toBe("Não deu.");
  });
});

describe("describeAccessDenied", () => {
  it("cobre os motivos de negação com o nome do app", () => {
    expect(describeAccessDenied("SUSPENDED", "MY·SHORT").message).toBe(
      "Seu acesso ao MY·SHORT está suspenso. Fale com quem administra o app.",
    );
    expect(describeAccessDenied("NOT_INVITED", "MY·SHORT").message).toBe(
      "Você ainda não tem acesso ao MY·SHORT. Peça um convite a quem administra o app.",
    );
    expect(describeAccessDenied("CLIENT_DISABLED", "MY·SHORT").message).toBe(
      "O MY·SHORT está desativado no momento. Fale com quem administra o app.",
    );
    expect(describeAccessDenied("APP_MFA_REQUIRED", "Financeiro").message).toBe(
      "O Financeiro exige a verificação em duas etapas. Entre de novo e cadastre o código para continuar.",
    );
    expect(describeAccessDenied("REVOKED").message).toBe(
      "Seu acesso a este app foi removido. Fale com quem administra o app.",
    );
  });

  it("motivo desconhecido cai numa mensagem genérica de acesso", () => {
    expect(describeAccessDenied("XYZ", "App").message).toBe("Você não tem acesso ao App.");
  });
});

describe("describeOidcError", () => {
  it("traduz códigos OIDC", () => {
    expect(describeOidcError("login_required").message).toBe("Sua sessão expirou. Entre de novo.");
    expect(describeOidcError("access_denied").code).toBe("access_denied");
    expect(describeOidcError("client_invalido").message).toContain("desativado");
  });
});
