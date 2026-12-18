import { defineTable } from "convex/server";
import { v } from "convex/values";
import {
  branding,
  clientSessionConfig,
  clientType,
  loginPageConfig,
  mapper,
  signupMode,
  userPrefsMode,
} from "../lib/validators";

export const clientsTables = {
  /** Aplicações (clients OIDC) de um tenant. */
  clients: defineTable({
    tenantId: v.id("tenants"),
    /** Identificador público, vai no `aud`. Único no GateKey inteiro. */
    clientId: v.string(),
    name: v.string(),
    type: clientType,
    /** SHA-256 (base64url) do secret; só em client confidencial. O secret nunca é guardado. */
    secretHash: v.optional(v.string()),
    /**
     * Credencial de servidor de app público (SPA): SHA-256 do segredo que só o backend do app
     * usa, e só no `client_credentials` (Management API). O login do navegador segue sem segredo.
     */
    serverSecretHash: v.optional(v.string()),
    /** URIs exatas ou curinga no fim do path; loopback aceita qualquer porta no authorize. */
    redirectUris: v.array(v.string()),
    postLogoutRedirectUris: v.array(v.string()),
    /** Origens CORS permitidas (estilo Keycloak): origens exatas e/ou `"+"` (deriva das redirectUris). */
    webOrigins: v.optional(v.array(v.string())),
    /**
     * Endpoint do app que recebe o OIDC Back-Channel Logout (POST `logout_token`) quando a
     * pessoa perde o acesso ao app (suspensão, remoção do último grant).
     */
    backchannelLogoutUri: v.optional(v.string()),
    /**
     * Também avisa o app (mesmo endpoint) quando os grants da pessoa mudam e ela segue com acesso,
     * para o app renovar o token na hora. Ligue só depois de o app usar o SDK que renova o token
     * ao ser recusado (`GateKeyAccessBoundary` com reautenticação); sem isso, o app mostraria
     * erro até o token velho vencer.
     */
    backchannelOnGrantChange: v.optional(v.boolean()),
    /** Aceita login com Google (#28). Desligado por padrão; tenant com MFA obrigatório trava. */
    allowGoogleLogin: v.optional(v.boolean()),
    /** Exige MFA na entrada deste app (#30). Só vale com o tenant em MFA opcional. */
    requireMfa: v.optional(v.boolean()),
    signupMode,
    /** Perfil dado a quem se cadastra num client `open`. Sem ele, o acesso fica pendente. */
    defaultProfile: v.optional(v.string()),
    userPrefsMode,
    /** Sobrescreve os padrões de sessão do tenant (só tokens/refresh). */
    session: v.optional(clientSessionConfig),
    mappers: v.array(mapper),
    /** Escopos da Management API que este client (confidencial) pode pedir no `client_credentials`. */
    managementScopes: v.optional(v.array(v.string())),
    branding: v.optional(branding),
    loginPage: v.optional(loginPageConfig),
    disabled: v.boolean(),
  })
    .index("by_clientId", ["clientId"])
    .index("by_tenant", ["tenantId"]),
};
