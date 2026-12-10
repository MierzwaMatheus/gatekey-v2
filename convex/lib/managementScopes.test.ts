import { describe, expect, test } from "vitest";
import {
  MANAGEMENT_SCOPES,
  assertManagementScopes,
  resolveTokenScopes,
} from "./managementScopes";

describe("managementScopes", () => {
  test("lista os escopos da Management API", () => {
    expect([...MANAGEMENT_SCOPES].sort()).toEqual([
      "entities:read",
      "entities:write",
      "grants:read",
      "grants:write",
      "invites:read",
      "invites:write",
      "notifications:write",
    ]);
  });

  test("assertManagementScopes recusa escopo desconhecido", () => {
    expect(() => assertManagementScopes(["entities:read"])).not.toThrow();
    expect(() => assertManagementScopes(["clients:write"])).toThrow();
    expect(() => assertManagementScopes(["access_schema:write"])).toThrow();
  });

  test("resolveTokenScopes devolve só o que o client pode e o app pediu", () => {
    expect(
      resolveTokenScopes(["entities:read", "grants:read"], ["grants:read", "grants:write"]),
    ).toEqual(["grants:read"]);
  });

  test("sem pedido, o token leva todos os permitidos", () => {
    expect(resolveTokenScopes(["invites:read", "entities:read"], [])).toEqual([
      "entities:read",
      "invites:read",
    ]);
  });

  test("client sem permissão não leva nenhum escopo de gestão", () => {
    expect(resolveTokenScopes(undefined, ["entities:read"])).toEqual([]);
    expect(resolveTokenScopes([], [])).toEqual([]);
  });

  test("ignora escopos que não são de gestão e duplicados", () => {
    expect(
      resolveTokenScopes(["entities:read"], ["openid", "entities:read", "entities:read"]),
    ).toEqual(["entities:read"]);
  });
});
