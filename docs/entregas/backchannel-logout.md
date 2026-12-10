# Entrega: back-channel logout (corte imediato)

## Feito

- **Client**: campo opcional `backchannelLogoutUri` (`convex/schema/clients.ts`). Validação em
  `convex/lib/redirectUris.ts` (`assertBackchannelLogoutUri`): https, ou http só em `127.0.0.1`,
  `localhost` e `[::1]`; sem fragmento nem credenciais na URL. Editável por `clients.create/update`
  (`null` remove), pelo painel (`ClientsSection`, campo "URL de back-channel logout") e pelas tools
  MCP `clients_create` e `clients_update`.
- **Discovery**: `backchannel_logout_supported: true` e `backchannel_logout_session_supported: false`.
- **Disparo** (`convex/backchannel.ts`, `scheduleBackchannelLogout`): agenda a action `deliver`
  quando a pessoa perde o acesso a um client que tem a URL:
  - suspensão (`suspension.suspend`);
  - remoção do último grant (`grants.revoke`) e `setUserClientGrants` deixando a lista vazia
    (cobre `grants_revoke`, `users_set_app_access`, painel e `tenantInvites`);
  - bloqueio geral (`oidc.store.blockUser`, global, por tenant ou por client): agora também sobe o
    `gv` de cada app em que a pessoa tem versão de acesso e avisa cada um.
  Mudar de perfil e continuar com acesso não dispara.
- **logout_token**: JWT RS256 assinado por `signJwt` (mesmo chaveiro, `kid` no header,
  `typ: logout+jwt`). Claims: `iss`, `aud` (clientId público), `sub` (userId), `iat`, `exp` (2 min),
  `jti`, `events`, `gv`. Sem `nonce` e sem `sid`.
- **Entrega**: POST `application/x-www-form-urlencoded` (`logout_token=...`), `redirect: "manual"`,
  timeout de 10 s. Até 3 tentativas (imediata, +30 s, +5 min); cada tentativa assina um token novo
  com o mesmo `gv`. Audit log: `backchannel.sent` e `backchannel.failed` (`attempt`, `gv`, `status`
  ou `error`, `final`, `target` só com origem e caminho; nunca o token nem a query da URL).
- **SDK** `@gatekey/convex` (`packages/sdk-convex/src/server.ts`, dependência nova `jose`):
  `verifyLogoutToken({ token, issuer, clientId, jwksUrl? })` devolve `{ sub, gv, iat, jti }` ou lança
  `GateKeyLogoutTokenError`; `isTokenRevoked({ tokenGv, tokenIat }, revocation)`. JWKS em cache por
  URL.
- **Docs**: `docs/sdk.md` seção 13 (código completo para o app), `docs/oidc.md`, `docs/mcp.md` e
  `packages/sdk-convex/README.md` (novo).
- **Reativação**: `reactivate` sobe o `gv` de novo; teste prova que o `gv` dos tokens novos é maior
  que o do `logout_token` e que reativar não envia nada.
- Refatoração: `bumpGrantVersion` foi para `convex/lib/grantVersion.ts` (reexportada por
  `grants.ts`) para o `oidc/store` usar sem ciclo de importação.

## Fora

- Os apps (MY·SHORT, Tucano): outro agente aplica a partir de `docs/sdk.md`, seção 13.
- Nenhum deploy, `convex dev` nem publicação (só `convex codegen`).
- Logout por sessão (`sid`): não existe; o aviso é por pessoa e por app.
- Fila de reentrega manual no painel: quem perder as 3 tentativas só aparece no audit log.
- Exclusão de usuário/conta: não existe fluxo no GateKey hoje; só o bloqueio (`blockUser`) é coberto.

## Dúvidas

- `blockUser` não tem chamador fora de testes hoje; se um fluxo de "desativar conta" for criado,
  basta chamá-la (ou `scheduleBackchannelLogout`) para herdar o aviso.
- O `iat` não é confiável na identity do Convex; o app confere por `gv` (`identity.gv`, número).
  O ramo por `iat` do `isTokenRevoked` só vale para token sem `gv` (o GateKey sempre emite `gv`).
- Quem apaga as linhas antigas de `gatekeyRevocations` no app: sugerido no doc (após o TTL do access
  token mais folga), a implementação fica com o app.
- Resposta do app: 2xx (o doc sugere 204). 400 para token inválido também causa nova tentativa.
