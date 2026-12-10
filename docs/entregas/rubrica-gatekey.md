# Rubrica com login pelo GateKey — parte do GateKey

## Feito
- **API de gestão de usuários** (`api-gestao-usuarios.md`): troca de papel sem deslogar,
  suspender/reativar por app, convite que dá acesso na hora a quem já tem conta e manda e-mail a
  quem não tem, convites pendentes com o acesso que vão receber.
- **Back-channel na troca de papel** (`backchannel-troca-papel.md`), opcional por client
  (`backchannelOnGrantChange`, desligado por padrão). Correção no SDK `@gatekey/convex`: depois da
  renovação o Convex passa a usar o token novo.
- **Importação com papel por pessoa**: `scripts/migrate-legacy-auth/run.ts --roles-table <tabela>`
  lê papel e suspensão de cada usuário na tabela do app (ex.: `userRoles` do Rubrica); quem não tem
  papel não é importado.
- **Login de conta sem acesso**: a tela mostrava "pedido expirado" porque o pedido some da consulta
  antes de a resposta com o motivo chegar. Agora mostra "Acesso negado" e o motivo.

## Ensaio em dev (`precise-ibis-124` + portfólio em `calculating-hornet-420`)
Login no painel, troca de papel, suspender e reativar, convite com e sem conta, revogar convite,
remover acesso, login do CLI do MCP (`rubrica mcp login`, loopback) e conta sem acesso: tudo ok.

## Fora
- `backchannelOnGrantChange` fica desligado para o Rubrica até ele tratar token revogado como
  `GateKeyAuthError` (hoje a troca de papel chega em até 5 min, na renovação do token).
- Publicar `@gatekey/react` e `@gatekey/convex` 0.2.1 no npm (precisa do login npm do dono do escopo).
