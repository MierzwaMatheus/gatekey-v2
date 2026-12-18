# Entrega: histórico de novidades no SDK

## Feito

- Query pública nova `sdk/announcements:list` (token do SDK): novidades do client no público do
  usuário, lidas e não lidas (`isRead`), **inclusive as vencidas**, mais novas primeiro, no máximo
  50. O prazo (`expiresAt`) passa a significar só "até quando o `WhatsNew` mostra"; apagar a
  novidade tira do histórico.
- `@gatekey/react` 0.3.1: hook `useAnnouncementHistory()` (`items`, `error`, `markRead`) e o tipo
  `GateKeyAnnouncementHistoryItem`. `@gatekey/convex` sobe junto para 0.3.1, sem mudança.
- Só acréscimo: `listUnread`, `markRead` e o `WhatsNew` não mudam; apps antigos não percebem.

## Fora

- Componente pronto de histórico no SDK (o app monta a própria tela com o hook).
- Paginação além das 50 mais recentes.

## Para ligar num app

Publicar o Convex do GateKey (o web não muda), depois atualizar o app para o SDK 0.3.1. Primeiro
app: Ramirez Oficina (página `/novidades`).

## Dúvidas

- `pnpm lint` acusa formatação do `README.md`, que já estava assim antes desta entrega.
