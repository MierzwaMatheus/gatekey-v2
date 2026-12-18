# MFA obrigatório por app (#30)

## Feito

- Chave `requireMfa` no client (`convex/schema/clients.ts`), no create/update, no painel
  (`ClientsSection`) e no MCP (`clients_create`/`clients_update`). O update registra `requireMfa` no
  audit (`client.updated`).
- Regra única em `convex/lib/appMfa.ts`: vale só com o tenant em opcional; passam a sessão
  verificada, a passkey e o Google.
- Checagem em quatro pontos: `getAuthRequest` (`appMfaRequired`), `completeAuthorization`
  (`APP_MFA_REQUIRED`), SSO por cookie (`validateSsoForAuthorize`) e renovação de token
  (`rotateRefreshToken` responde `invalid_grant` sem revogar a família: depois do cadastro, renova de
  novo).
- Login leva ao `/mfa/cadastrar` com o pedido do app. A tela explica a exigência e tem "Voltar ao
  app" (`denyForAppMfa`, motivo `APP_MFA_REQUIRED`).
- Pessoa cuja política efetiva é "desligado" (só tenants com MFA desligado) consegue cadastrar quando
  vem de um app que exige: `startTotpEnrollment`/`confirmTotpEnrollment` aceitam `authRequestId`.

## Fora

- Claim `amr`/`acr` no id_token.
- Exigir MFA por perfil ou por usuário dentro do app.
- Painel `/admin` (segue com a regra própria de login forte).

## Dúvidas

- Nenhuma pendente.
