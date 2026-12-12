# Entrega — Acesso em lote por app

## Feito

- **Backend (`convex/bulkAccess.ts`):** lista de quem tem acesso ao app (uma linha por grant, usuários e convidados), prévia e aplicação do lote de adicionar (soma ou substitui, por linha) e prévia e aplicação da revogação por grant. Tudo ou nada numa mutação, teto de 200 pessoas, pessoa repetida recusada, erro de linha como `BULK_LINE` com o índice. Grava pelos caminhos de sempre (`setUserClientGrants`, `setInvitePendingGrants`), então gv, backchannel, refresh tokens e `atLeastOne` valem como no painel do usuário.
- **Auditoria:** grants do lote com `source: "bulk"` e `batchId`; acessos de convidado idem.
- **Admin (`convex/admin/bulkAccess.ts`):** funções públicas com `requireClientAdmin` (super admin ou admin do tenant).
- **MCP:** `access_bulk_list`, `access_bulk_preview_add`, `access_bulk_add` (`confirm`), `access_bulk_preview_revoke`, `access_bulk_revoke` (`confirm`). Documentado em `docs/mcp.md`.
- **Schema:** índice `by_client` em `pendingAppAccess`.
- **Tela (`apps/web/src/pages/admin/clientAccess/`):** botão "Liberar acesso em lote" em cada app da lista de Clients; página com níveis de acesso, lista de quem já tem acesso (filtro por perfil, revogar selecionados com prévia do impacto) e montagem do lote (base, pessoas com busca e e-mails colados, ajuste por linha guardando só a diferença, conflitos resolvidos na linha, confirmação antes de salvar). `GrantEditor` extraído do painel do usuário e reusado.

## Fora

- Gestor delegado (`managesUsers`) usando o lote.
- Modelos de configuração salvos.
- Convidar e-mail desconhecido pelo lote.
- Aviso ao sair pela navegação interna do painel (só `beforeunload`).

## Dúvidas

- Nenhuma bloqueante.
