import { describe, expect, test } from "vitest";
import { buildAccessClaims, type TokenUserContext } from "./claims";

const alice: TokenUserContext = {
  gv: 3,
  email: "alice@mmlo.app",
  metadata: { name: "Alice", picture: "https://cdn.mmlo.app/a.png", departamento: "eng" },
  grants: [
    {
      profile: "gerente",
      scopes: ["pedidos:ler", "pedidos:escrever"],
      modifiers: ["pode_estornar"],
      dimensions: [
        {
          dimension: "unidade",
          entityId: "ent_1",
          externalId: "loja-sp",
          entityType: "loja",
          name: "Loja SP",
        },
      ],
    },
    {
      profile: "vendedor",
      scopes: ["pedidos:ler", "relatorios:ler"],
      modifiers: [],
      dimensions: [{ dimension: "unidade", entityId: "ent_2", entityType: "loja", name: "Loja RJ" }],
    },
  ],
};

describe("buildAccessClaims — base fixa (#12)", () => {
  test("monta access, roles, grants com entidade, gv e profile", () => {
    const claims = buildAccessClaims({ user: alice, clientId: "gk_app" });

    expect(claims).toEqual({
      gv: 3,
      access: {
        profiles: ["gerente", "vendedor"],
        scopes: ["pedidos:escrever", "pedidos:ler", "relatorios:ler"],
        modifiers: ["pode_estornar"],
      },
      roles: ["gerente", "vendedor"],
      grants: [
        {
          profile: "gerente",
          scopes: ["pedidos:ler", "pedidos:escrever"],
          modifiers: ["pode_estornar"],
          dimensions: { unidade: { id: "loja-sp", type: "loja", name: "Loja SP" } },
        },
        {
          profile: "vendedor",
          scopes: ["pedidos:ler", "relatorios:ler"],
          modifiers: [],
          dimensions: { unidade: { id: "ent_2", type: "loja", name: "Loja RJ" } },
        },
      ],
      profile: {
        email: "alice@mmlo.app",
        email_verified: true,
        name: "Alice",
        picture: "https://cdn.mmlo.app/a.png",
      },
    });
  });

  test("profile não despeja o metadata livre e omite e-mail ausente", () => {
    const claims = buildAccessClaims({
      user: { gv: 0, email: null, metadata: { departamento: "eng", name: 42 }, grants: [] },
      clientId: "gk_app",
    });
    expect(claims.profile).toEqual({});
    expect(claims.roles).toEqual([]);
    expect(claims.grants).toEqual([]);
    expect(claims.access).toEqual({ profiles: [], scopes: [], modifiers: [] });
  });
});
