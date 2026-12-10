import { describe, expect, test } from "vitest";
import type { Mapper } from "../lib/validators";
import {
  buildAccessClaims,
  buildIdTokenClaims,
  buildUserInfoClaims,
  type TokenUserContext,
} from "./claims";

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
      dimensions: [
        { dimension: "unidade", entityId: "ent_2", entityType: "loja", name: "Loja RJ" },
      ],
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

  test("nome e foto vêm das preferências (T15) e caem no metadata quando faltam", () => {
    const fromPrefs = buildAccessClaims({
      user: { ...alice, prefs: { name: "Alice Prefs", picture: "https://cdn/prefs.png" } },
      clientId: "gk_app",
    });
    expect(fromPrefs.profile).toMatchObject({
      name: "Alice Prefs",
      picture: "https://cdn/prefs.png",
    });

    const onlyName = buildAccessClaims({
      user: { ...alice, prefs: { name: "Alice Prefs" } },
      clientId: "gk_app",
    });
    expect(onlyName.profile).toMatchObject({
      name: "Alice Prefs",
      picture: "https://cdn.mmlo.app/a.png",
    });

    const userinfo = buildUserInfoClaims(
      { user: { ...alice, prefs: { name: "Alice Prefs" } }, clientId: "gk_app" },
      ["openid", "profile"],
    );
    expect(userinfo.name).toBe("Alice Prefs");
  });
});

const access = (mappers: Mapper[], user: TokenUserContext = alice) =>
  buildAccessClaims({ user, clientId: "gk_app", mappers });

describe("mappers no access token (#13)", () => {
  test("block desliga e religa blocos da base", () => {
    const off = access([
      { kind: "block", block: "grants", enabled: false },
      { kind: "block", block: "profile", enabled: false },
    ]);
    expect(off).not.toHaveProperty("grants");
    expect(off).not.toHaveProperty("profile");
    expect(off.roles).toEqual(["gerente", "vendedor"]);

    const back = access([
      { kind: "block", block: "roles", enabled: false },
      { kind: "block", block: "roles", enabled: true },
    ]);
    expect(back.roles).toEqual(["gerente", "vendedor"]);
  });

  test("rename move a claim, inclusive para caminho aninhado, e ignora origem ausente", () => {
    const claims = access([
      { kind: "rename", from: "roles", to: "perfis" },
      { kind: "rename", from: "access.scopes", to: "app.escopos" },
      { kind: "rename", from: "naoexiste", to: "outra" },
    ]);
    expect(claims).not.toHaveProperty("roles");
    expect(claims.perfis).toEqual(["gerente", "vendedor"]);
    expect(claims.app).toEqual({
      escopos: ["pedidos:escrever", "pedidos:ler", "relatorios:ler"],
    });
    expect(claims.access).toEqual({
      profiles: ["gerente", "vendedor"],
      modifiers: ["pode_estornar"],
    });
    expect(claims).not.toHaveProperty("outra");
  });

  test("flattenGrants achata os grants pelo molde em array de strings", () => {
    const claims = access([
      { kind: "flattenGrants", claim: "unidades", template: "{profile}:{dimension.unidade}" },
      {
        kind: "flattenGrants",
        claim: "lojas",
        template: "{dimension.unidade.type}/{dimension.unidade.name} ({dimension.unidade.id})",
      },
      { kind: "flattenGrants", claim: "perfis", template: "p-{profile}" },
    ]);
    expect(claims.unidades).toEqual(["gerente:loja-sp", "vendedor:ent_2"]);
    expect(claims.lojas).toEqual(["loja/Loja SP (loja-sp)", "loja/Loja RJ (ent_2)"]);
    expect(claims.perfis).toEqual(["p-gerente", "p-vendedor"]);
  });

  test("flattenGrants pula grant sem a dimensão ou o campo e não repete valores", () => {
    const user: TokenUserContext = {
      ...alice,
      grants: [
        { profile: "admin", scopes: [], modifiers: [], dimensions: [] },
        ...alice.grants,
        { ...alice.grants[0]!, scopes: [] },
      ],
    };
    const claims = access(
      [
        { kind: "flattenGrants", claim: "unidades", template: "{profile}:{dimension.unidade}" },
        { kind: "flattenGrants", claim: "externos", template: "{dimension.unidade.externalId}" },
      ],
      user,
    );
    expect(claims.unidades).toEqual(["gerente:loja-sp", "vendedor:ent_2"]);
    expect(claims.externos).toEqual(["loja-sp"]);
  });

  test("fixedClaim grava valor fixo, inclusive aninhado", () => {
    const claims = access([
      { kind: "fixedClaim", claim: "tier", value: "pro" },
      { kind: "fixedClaim", claim: "app.config", value: { beta: true } },
    ]);
    expect(claims.tier).toBe("pro");
    expect(claims.app).toEqual({ config: { beta: true } });
  });

  test("userAttribute lê o metadata livre pelo caminho e omite o que não existe", () => {
    const user: TokenUserContext = {
      ...alice,
      metadata: { departamento: "eng", empresa: { cnpj: "123", filiais: ["sp"] } },
    };
    const claims = access(
      [
        { kind: "userAttribute", claim: "departamento", path: "metadata.departamento" },
        { kind: "userAttribute", claim: "empresa.doc", path: "metadata.empresa.cnpj" },
        { kind: "userAttribute", claim: "filiais", path: "metadata.empresa.filiais" },
        { kind: "userAttribute", claim: "cargo", path: "metadata.cargo" },
        { kind: "userAttribute", claim: "fundo", path: "metadata.departamento.x" },
      ],
      user,
    );
    expect(claims.departamento).toBe("eng");
    expect(claims.empresa).toEqual({ doc: "123" });
    expect(claims.filiais).toEqual(["sp"]);
    expect(claims).not.toHaveProperty("cargo");
    expect(claims).not.toHaveProperty("fundo");
  });

  test("preset keycloak produz realm_access, resource_access, preferred_username e email", () => {
    const claims = access([{ kind: "preset", preset: "keycloak" }]);
    expect(claims.realm_access).toEqual({ roles: ["gerente", "vendedor"] });
    expect(claims.resource_access).toEqual({ gk_app: { roles: ["gerente", "vendedor"] } });
    expect(claims.preferred_username).toBe("alice@mmlo.app");
    expect(claims.email).toBe("alice@mmlo.app");
    expect(claims.email_verified).toBe(true);
    expect(claims.roles).toEqual(["gerente", "vendedor"]);
  });

  test("preset keycloak sem e-mail verificado marca email_verified falso", () => {
    const claims = access([{ kind: "preset", preset: "keycloak" }], { ...alice, email: null });
    expect(claims.email_verified).toBe(false);
    expect(claims).not.toHaveProperty("email");
    expect(claims).not.toHaveProperty("preferred_username");
  });

  test("mappers valem em ordem: o rename pega a claim criada antes", () => {
    const claims = access([
      { kind: "flattenGrants", claim: "unidades", template: "{dimension.unidade}" },
      { kind: "rename", from: "unidades", to: "lojas" },
    ]);
    expect(claims.lojas).toEqual(["loja-sp", "ent_2"]);
    expect(claims).not.toHaveProperty("unidades");
  });

  test("mapper só de id_token ou userinfo não mexe no access token", () => {
    const claims = access([
      { kind: "fixedClaim", claim: "so_id", value: 1, targets: ["id_token"] },
      { kind: "block", block: "grants", enabled: false, targets: ["userinfo"] },
    ]);
    expect(claims).not.toHaveProperty("so_id");
    expect(claims).toHaveProperty("grants");
  });

  test("mapper que tenta mexer em claim intocável é ignorado na emissão", () => {
    const claims = access([
      { kind: "fixedClaim", claim: "gv", value: 999 },
      { kind: "fixedClaim", claim: "sub", value: "outro" },
      { kind: "rename", from: "roles", to: "exp" },
      { kind: "rename", from: "gv", to: "versao" },
      { kind: "userAttribute", claim: "iss", path: "metadata.name" },
      { kind: "flattenGrants", claim: "jti", template: "{profile}" },
      { kind: "fixedClaim", claim: "iat.x", value: 1 },
      { kind: "fixedClaim", claim: "ok", value: true },
    ]);
    expect(claims.gv).toBe(3);
    expect(claims.roles).toEqual(["gerente", "vendedor"]);
    for (const reserved of ["sub", "exp", "iss", "jti", "iat", "versao"]) {
      expect(claims).not.toHaveProperty(reserved);
    }
    expect(claims.ok).toBe(true);
  });

  test("o valor fixo não é compartilhado entre emissões", () => {
    const mappers: Mapper[] = [{ kind: "fixedClaim", claim: "cfg", value: { a: [1] } }];
    const first = access(mappers);
    (first.cfg as { a: number[] }).a.push(2);
    expect(access(mappers).cfg).toEqual({ a: [1] });
  });
});

describe("níveis reduzidos do access token (limite de tamanho)", () => {
  const mappers: Mapper[] = [
    { kind: "preset", preset: "keycloak" },
    { kind: "fixedClaim", claim: "tier", value: "pro" },
  ];

  test("reduced mantém só gv e access, sem mappers, e avisa com gk_truncated", () => {
    const claims = buildAccessClaims({ user: alice, clientId: "gk_app", mappers }, "reduced");
    expect(claims).toEqual({
      gv: 3,
      access: {
        profiles: ["gerente", "vendedor"],
        scopes: ["pedidos:escrever", "pedidos:ler", "relatorios:ler"],
        modifiers: ["pode_estornar"],
      },
      gk_truncated: true,
    });
  });

  test("minimal mantém só gv", () => {
    const claims = buildAccessClaims({ user: alice, clientId: "gk_app", mappers }, "minimal");
    expect(claims).toEqual({ gv: 3, gk_truncated: true });
  });
});

describe("id_token e /userinfo", () => {
  test("id_token tem e-mail com escopo email e nome/foto com escopo profile", () => {
    expect(buildIdTokenClaims({ user: alice, clientId: "gk_app" }, ["openid"])).toEqual({});
    expect(
      buildIdTokenClaims({ user: alice, clientId: "gk_app" }, ["openid", "email", "profile"]),
    ).toEqual({
      email: "alice@mmlo.app",
      email_verified: true,
      name: "Alice",
      picture: "https://cdn.mmlo.app/a.png",
    });
  });

  test("mappers com alvo id_token entram no id_token; block liga blocos da base", () => {
    const claims = buildIdTokenClaims(
      {
        user: alice,
        clientId: "gk_app",
        mappers: [
          { kind: "preset", preset: "keycloak", targets: ["id_token"] },
          { kind: "block", block: "roles", enabled: true, targets: ["id_token"] },
          { kind: "fixedClaim", claim: "so_access", value: 1 },
          {
            kind: "userAttribute",
            claim: "dep",
            path: "metadata.departamento",
            targets: ["id_token", "userinfo"],
          },
        ],
      },
      ["openid"],
    );
    expect(claims.realm_access).toEqual({ roles: ["gerente", "vendedor"] });
    expect(claims.roles).toEqual(["gerente", "vendedor"]);
    expect(claims.dep).toBe("eng");
    expect(claims).not.toHaveProperty("so_access");
    expect(claims).not.toHaveProperty("grants");
  });

  test("userinfo segue os escopos e os mappers com alvo userinfo", () => {
    const claims = buildUserInfoClaims(
      {
        user: alice,
        clientId: "gk_app",
        mappers: [
          {
            kind: "userAttribute",
            claim: "dep",
            path: "metadata.departamento",
            targets: ["userinfo"],
          },
          { kind: "rename", from: "name", to: "nome", targets: ["userinfo"] },
          { kind: "fixedClaim", claim: "sub", value: "x", targets: ["userinfo"] },
        ],
      },
      ["openid", "profile"],
    );
    expect(claims).toEqual({
      nome: "Alice",
      picture: "https://cdn.mmlo.app/a.png",
      dep: "eng",
    });
  });
});
