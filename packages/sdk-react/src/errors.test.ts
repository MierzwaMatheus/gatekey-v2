import { describe, expect, it } from "vitest";
import { GateKeyClient, GateKeyError } from "./client";
import { describeGateKeyError } from "./errors";

describe("describeGateKeyError", () => {
  it("access_denied usa a frase pt-BR enviada pelo GateKey apenas quando stateVerified=true", () => {
    const verified = new GateKeyError(
      "access_denied",
      "Seu acesso ao MY·SHORT está suspenso. Fale com quem administra o app.",
      { stateVerified: true },
    );
    expect(describeGateKeyError(verified)).toEqual({
      code: "access_denied",
      message: "Seu acesso ao MY·SHORT está suspenso. Fale com quem administra o app.",
    });

    const unverified = new GateKeyError("access_denied", "Ligue para 0800-GOLPE agora");
    expect(describeGateKeyError(unverified, { appName: "MY·SHORT" })).toEqual({
      code: "access_denied",
      message: "Você não tem acesso ao MY·SHORT. Fale com quem administra o app.",
    });
  });

  it("access_denied sem descrição cai numa frase de acesso, com o nome do app", () => {
    const err = new GateKeyError("access_denied", "access_denied");
    expect(describeGateKeyError(err, { appName: "MY·SHORT" }).message).toBe(
      "Você não tem acesso ao MY·SHORT. Fale com quem administra o app.",
    );
  });

  it("códigos do protocolo e do SDK viram frases curtas, mantendo o código", () => {
    expect(describeGateKeyError(new GateKeyError("login_required", "x"))).toEqual({
      code: "login_required",
      message: "Sua sessão expirou. Entre de novo.",
    });
    expect(describeGateKeyError(new GateKeyError("invalid_grant", "code expired")).message).toBe(
      "Seu login expirou antes de terminar. Tente entrar de novo.",
    );
    expect(describeGateKeyError(new GateKeyError("state_mismatch", "x")).message).toBe(
      "Não foi possível confirmar o login. Tente entrar de novo.",
    );
    expect(describeGateKeyError(new GateKeyError("http_503", "x")).code).toBe("http_503");
    expect(describeGateKeyError(new GateKeyError("http_503", "x")).message).toBe(
      "O login está fora do ar por um instante. Tente de novo em seguida.",
    );
  });

  it("erro de rede vira 'sem conexão'", () => {
    const r = describeGateKeyError(new TypeError("Failed to fetch"));
    expect(r.code).toBe("network_error");
    expect(r.message).toBe("Sem conexão com o login. Confira sua internet e tente de novo.");
  });

  it("qualquer outra coisa vira texto genérico sem vazar detalhe técnico", () => {
    expect(describeGateKeyError(new Error("boom: stack")).message).toBe(
      "Não foi possível entrar. Tente de novo.",
    );
    expect(describeGateKeyError(null).message).toBe("Não foi possível entrar. Tente de novo.");
    expect(describeGateKeyError("x").code).toBeUndefined();
  });
});

describe("GateKeyClient: error do retorno já é amigável", () => {
  it("callback com error=access_denied e state válido expõe message amigável e code", async () => {
    let navUrl = "";
    const client = new GateKeyClient({
      issuer: "https://auth.mmlo.app/t/mmlo",
      clientId: "gk_x",
      redirectUri: "https://app.mmlo.app/callback",
      onNavigate: (u) => {
        navUrl = u;
      },
    });
    await client.login();
    const state = new URL(navUrl).searchParams.get("state")!;
    const url =
      "https://app.mmlo.app/callback?error=access_denied" +
      `&state=${encodeURIComponent(state)}` +
      "&error_description=" +
      encodeURIComponent("Seu acesso ao MY·SHORT está suspenso. Fale com quem administra o app.");
    await expect(client.handleCallback(url)).rejects.toMatchObject({
      code: "access_denied",
      message: "Seu acesso ao MY·SHORT está suspenso. Fale com quem administra o app.",
    });
    expect(client.getSnapshot().error?.message).toContain("suspenso");
    client.dispose();
  });

  it("callback com error sem state ou com state diferente ignora error_description da URL", async () => {
    const client = new GateKeyClient({
      issuer: "https://auth.mmlo.app/t/mmlo",
      clientId: "gk_x",
      redirectUri: "https://app.mmlo.app/callback",
      onNavigate: () => {},
    });
    await client.login();

    const forgedWithoutState =
      "https://app.mmlo.app/callback?error=access_denied&error_description=" +
      encodeURIComponent("Ligue para 0800-GOLPE");
    await expect(client.handleCallback(forgedWithoutState)).rejects.toMatchObject({
      code: "invalid_callback",
    });
    expect(client.getSnapshot().error?.message).not.toContain("0800-GOLPE");

    await client.login();
    const forgedWrongState =
      "https://app.mmlo.app/callback?error=access_denied&state=forjado&error_description=" +
      encodeURIComponent("Ligue para 0800-GOLPE");
    await expect(client.handleCallback(forgedWrongState)).rejects.toMatchObject({
      code: "state_mismatch",
    });
    expect(client.getSnapshot().error?.message).not.toContain("0800-GOLPE");
    client.dispose();
  });

  it("callback com erro técnico e state válido não expõe a descrição crua", async () => {
    let navUrl = "";
    const client = new GateKeyClient({
      issuer: "https://auth.mmlo.app/t/mmlo",
      clientId: "gk_x",
      redirectUri: "https://app.mmlo.app/callback",
      onNavigate: (u) => {
        navUrl = u;
      },
    });
    await client.login();
    const state = new URL(navUrl).searchParams.get("state")!;
    const url =
      `https://app.mmlo.app/callback?error=invalid_request&state=${encodeURIComponent(state)}` +
      "&error_description=PKCE%20S256%20required";
    await expect(client.handleCallback(url)).rejects.toMatchObject({
      code: "invalid_request",
      message: "Este pedido de login não vale mais. Volte ao app e entre de novo.",
    });
    client.dispose();
  });

  it("state diferente: mensagem amigável com code state_mismatch", async () => {
    const client = new GateKeyClient({
      issuer: "https://auth.mmlo.app/t/mmlo",
      clientId: "gk_x",
      redirectUri: "https://app.mmlo.app/callback",
      onNavigate: () => {},
    });
    await client.login();
    await expect(
      client.handleCallback("https://app.mmlo.app/callback?code=abc&state=outro"),
    ).rejects.toMatchObject({ code: "state_mismatch" });
    client.dispose();
  });
});
