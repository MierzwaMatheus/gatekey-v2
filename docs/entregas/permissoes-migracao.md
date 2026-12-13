# Permissões — onda 6 (migração de dados)

## Feito

- `convex/migrations/permissions.ts`:
  - `run` (internalAction), args `{ dryRun?: boolean, batchSize?: number }` (lote padrão 100).
    Percorre `accessSchemas`, `grants`, `invites`, `pendingAppAccess` e `notifications` e devolve
    `{ dryRun, <tabela>: { converted, skipped, errors: [{ id, error }] } }`.
    CLI: `npx convex run migrations/permissions:run '{"dryRun": true}'`.
  - `migrateBatch` (internalMutation): um lote de uma tabela por cursor (`paginate`).
- accessSchema: escopos e modificadores viram `permissions` (mesma key = uma só; descrição do
  escopo, senão a do modificador; `requires` do modificador). Perfil: `defaultScopes` →
  `defaultPermissions`; `modifiers` → `permissions`. Resultado passa por `validateAccessSchema`;
  o que falha não é gravado e volta em `errors`. `version` sobe só quando grava.
- Grants, convites (todos) e `pendingAppAccess.grants[]`: `permissions = união(scopes, modifiers)`.
- Notificação com público `grants`: `scopes` → `permissions`.
- Idempotente: documento no formato novo é pulado.

## Diferença do plano (decisão 6)

- Perfil com `modifiers` aceita **os escopos do app + esses modificadores**, não só os
  modificadores. Antes, escopo valia para qualquer perfil e `modifiers` só restringia
  modificadores; copiar só os modificadores tiraria dos grants existentes escopos que eles têm
  (ex.: `revisor` com `modifiers: ["editor"]` perderia `pedidos:read`).

## Dúvidas

- Perfil com `modifiers: []` num app sem escopos: antes = nenhum modificador; depois da migração
  vira lista vazia, que no formato novo significa "aceita todas". Caso raro; não tratado.
