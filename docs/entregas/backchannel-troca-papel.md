# Entrega: aviso imediato na troca de perfil (back-channel sem logout)

## Feito

- **Decisão de semântica: o `logout_token` atual já serve, sem claim nova.** `isTokenRevoked`
  recusa só `tokenGv < revocation.gv`; o app apenas grava o `gv` (nada apaga sessão) e o refresh
  token não é revogado na troca de perfil. Token velho cai, token novo (com `gv` igual ao do
  aviso) passa. O corte total se distingue pelo refresh (falha), não pelo aviso.
- **GateKey** (`convex/backchannel.ts`, `convex/grants.ts`): `scheduleBackchannelLogout` ganhou
  `reason: "grants_changed"`. Dispara com o `gv` novo em: grant concedido a quem já tinha acesso
  (`createGrant`, inclui convite/aprovação), revogação de um grant que não é o último e
  `setForUserClient` (`users_set_app_access`, painel) que mantém acesso. Um único aviso por
  chamada de `setForUserClient`, mesmo trocando vários grants; no-op e primeira concessão não avisam.
  Último grant/suspensão/bloqueio seguem como antes (corte total, refresh revogado).
- **Opção por client `backchannelOnGrantChange`** (default desligada): schema, `clients.create/update`,
  `admin.clients`, MCP `clients_create`/`clients_update`, painel (checkbox em Clients). O aviso de
  troca só vai para clients com a opção ligada.
- **SDK** (`packages/sdk-convex/src/react.ts`): achado um problema real. `GateKeyAccessBoundary`
  já forçava a renovação, mas o `ConvexReactClient` só rebusca o token quando a identidade do
  `fetchAccessToken` muda ou o token está para vencer (erro lançado dentro de uma função do app
  não é erro de protocolo). Resultado: token novo no GateKey, token velho no websocket do Convex,
  queries recusadas em loop até o velho vencer (até 5 min). Agora, depois de renovar com sucesso,
  o boundary sobe uma "época" e o `fetchAccessToken` do `useConvexAuthFromGateKey` muda de
  identidade, e o `ConvexProviderWithAuth` autentica de novo com o token novo. Se a renovação
  falha (corte total), nada muda: o app cai na tela de entrada como antes.
- **Docs**: `docs/sdk.md` seção 13 (nova subseção "Troca de perfil sem logout"), `docs/token.md`
  (`gv`), `docs/mcp.md`.
- Testes: `convex/backchannel.test.ts` (6 novos/ajustados) e `packages/sdk-convex/src/boundary.test.tsx` (2 novos).

## Compatibilidade com os apps em produção (@gatekey/convex 0.2.0)

Lido: Códice (`convex/gatekeyRevocations.ts`, `lib/currentUser.ts`, `http.ts`, `src/main.tsx`),
MY·SHORT (encurtador) e Tucano (mesmo padrão; `main.tsx` com `GateKeyAccessBoundary`), e o Rubrica
(`packages/core`, mesmo padrão com `assertNotRevoked`). Antares não está na pasta de projetos
pessoais; não foi lido (assumido igual, confirmar).

- **Servidor deles: correto sem mudança.** `/gatekey/logout` só chama `record` (guarda o maior
  `gv`); `assertNotRevoked` recusa só `gv` menor; nada apaga sessão nem refresh.
- **Navegador deles (0.2.0): NÃO seguro de ligar ainda.** O boundary 0.2.0 renova, mas o Convex
  segue com o token velho, e a recusa se repete até ele vencer. Por isso a opção
  `backchannelOnGrantChange` nasce desligada: com ela desligada, os 4 apps funcionam exatamente
  como hoje, com zero mudança. Para ligar, cada app precisa atualizar `@gatekey/convex` (versão
  com esta correção; falta publicar/revendorizar o tarball) e só então ligar a opção.
- Rubrica: o erro do servidor é um `Error` simples ("Acesso revogado no GateKey: entre de novo"),
  que o regex de `isGateKeyAccessError` (`GateKeyAuthError: Acesso revogado|Autenticação obrigatória`)
  não reconhece; antes de ligar a opção lá, trocar para `GateKeyAuthError` ou ajustar o app.

## Fora

- Não publiquei nem versionei o pacote `@gatekey/convex` (bump de versão, tarball dos apps).
- Nenhum app foi alterado; nenhum deploy, `convex dev` ou push.
- Sem claim nova nem evento distinto no `logout_token` (não foi preciso).

## Dúvidas

- Versão do SDK: bump para 0.3.0 e novo tarball em cada app ficam com quem publica.
- Ligar a opção automaticamente por versão do SDK não é possível (o GateKey não sabe qual SDK o
  app usa); fica manual por client.
- Antares: confirmar que o consumo é o mesmo padrão antes de ligar a opção.
