import { describe, expect, it } from "vitest";
import {
  createGateKeyAuthConfig,
  gateKeyAuthProvider,
  GateKeyAuthError,
  getAccessFromIdentity,
  requireAccess,
  requireAuth,
} from "./server";

describe("@gatekey/convex server", () => {
  it("gera configuração customJwt para auth.config.ts com issuer do tenant, JWKS e applicationID = clientId", () => {
    const provider = gateKeyAuthProvider({
      issuer: "https://auth.mmlo.app/t/mmlo/",
      clientId: "gk_tucano",
    });

    expect(provider).toEqual({
      type: "customJwt",
      applicationID: "gk_tucano",
      issuer: "https://auth.mmlo.app/t/mmlo",
      jwks: "https://auth.mmlo.app/t/mmlo/jwks",
      algorithm: "RS256",
    });

    const config = createGateKeyAuthConfig({
      issuer: "https://auth.mmlo.app/t/mmlo",
      clientId: "gk_tucano",
    });

    expect(config.providers).toEqual([provider]);
  });

  it("requireAuth rejeita chamada não autenticada com UNAUTHENTICATED", async () => {
    const ctx = { auth: { getUserIdentity: async () => null } };
    await expect(requireAuth(ctx)).rejects.toThrow(GateKeyAuthError);
    await expect(requireAuth(ctx)).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
  });

  it("requireAccess valida profile, permission e dimension a partir das claims de ctx.auth.getUserIdentity()", async () => {
    const identity = {
      tokenIdentifier: "https://auth.mmlo.app/t/mmlo|user_1",
      subject: "user_1",
      issuer: "https://auth.mmlo.app/t/mmlo",
      email: "alice@mmlo.app",
      gv: 2,
      roles: ["gerente"],
      access: {
        profiles: ["gerente"],
        permissions: ["pedidos:escrever", "pedidos:ler", "pode_estornar"],
      },
      grants: [
        {
          profile: "gerente",
          permissions: ["pedidos:escrever", "pedidos:ler", "pode_estornar"],
          dimensions: {
            unidade: { id: "loja-sp", type: "loja", name: "Loja SP" },
          },
        },
        {
          profile: "gerente",
          permissions: ["pedidos:ler"],
          dimensions: {
            unidade: { id: "loja-rj", type: "loja", name: "Loja RJ" },
          },
        },
      ],
    };

    const ctx = { auth: { getUserIdentity: async () => identity } };

    const ok = await requireAccess(ctx, {
      profile: "gerente",
      permission: "pedidos:escrever",
      dimension: { unidade: "loja-sp" },
    });
    expect(ok.identity.subject).toBe("user_1");
    expect(ok.access.gv).toBe(2);

    // Permissão pedidos:escrever não existe na loja-rj
    await expect(
      requireAccess(ctx, {
        profile: "gerente",
        permission: "pedidos:escrever",
        dimension: { unidade: "loja-rj" },
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    // Permissão sem fixar perfil, inclusive o antigo modificador
    await expect(requireAccess(ctx, { permission: "pode_estornar" })).resolves.toBeTruthy();
    await expect(
      requireAccess(ctx, { permission: "pode_estornar", dimension: { unidade: "loja-rj" } }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    // Perfil inexistente
    await expect(requireAccess(ctx, { profile: "admin" })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
  });

  it("lê claims achatadas com ponto retornadas pelo Custom JWT do Convex", () => {
    const identity = {
      tokenIdentifier: "https://auth.mmlo.app/t/mmlo|user_2",
      subject: "user_2",
      issuer: "https://auth.mmlo.app/t/mmlo",
      gv: 5,
      "access.profiles": ["operador"],
      "access.permissions": ["estoque:ler"],
    };

    const parsed = getAccessFromIdentity(identity);
    expect(parsed.gv).toBe(5);
    expect(parsed.roles).toEqual(["operador"]);
    expect(parsed.access.permissions).toEqual(["estoque:ler"]);
  });
});
