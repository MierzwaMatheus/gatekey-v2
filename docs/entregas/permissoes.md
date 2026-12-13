# Entrega — Unificação de escopos e modificadores em `permissions`

Branch no GateKey: `feat/permissoes` (SDKs em `0.3.0`).
Escopo e decisões: `docs/plano-permissoes.md`.

## Feito

### GateKey v2 (`feat/permissoes`)
- **Regras e schema (Onda 1):** `permissions` com `key`, `description` e `requires` (cadeia); perfis com `permissions` (aceitas; vazia = aceita todas) e `defaultPermissions` (subconjunto das aceitas). Validação de chave duplicada, `requires` inexistente, ciclo em `requires`, permissão desconhecida e `requires` não atendido no perfil ou no grant. Campos antigos mantidos opcionais no schema até a segunda publicação pós-migração.
- **Grants, convites, lotes, gestão delegada e notificações/novidades (Onda 2 + ajustes de review):** `grantInput` aceita só `permissions`; validação por perfil + `requires` + `defaultPermissions`; leitura compatível de documentos legados via `grantPermissions`; gestão delegada restringe gestor a subconjunto das próprias permissões e projeta `permissions` em `listScopedUsers`; `notifications` e `announcements` normalizam público `grants` para sempre gravar `permissions` sem `scopes`.
- **Token/OIDC, Management API, MCP e docs (Onda 3):** virada total na saída — token, userinfo, Management API e MCP falam só `permissions` (`access.permissions`, `grants[].permissions`). Escopos OIDC (`openid`, `profile`, `email`, `offline_access`) e `managementScopes` (`grants:read`, etc.) preservados. Atualizados `docs/token.md`, `docs/management-api.md` e `docs/mcp.md`.
- **SDK `0.3.0` (Onda 4):** `@gatekey/react` (`hasPermission`, `can({ permission })`, `<RequireAccess permission>`, `DelegatedGrantInput`/`DelegatedUser`) e `@gatekey/convex` (`requireAccess`/`hasAccess` com `permission`, claims `permissions`). Atualizados `docs/sdk.md` e READMEs; tarballs empacotados em `0.3.0`.
- **Painel web (Onda 5):** seção única "Permissões" no editor, preview e guia de schema; colunas "Aceita" e "Vem marcada" por perfil; encadeamento de `requires` e modelos prontos atualizados; formulários de grant, convites, pendências, delegação, lote (`bulkLines`) e novidades migrados para `permissions`.
- **Migração de dados (Onda 6 + ajuste de review):** `internal.migrations.permissions.run` idempotente, em lotes, com `dryRun`, cobrindo `accessSchemas`, `grants`, `invites`, `pendingAppAccess`, `notifications` e `announcements`. Executada e verificada em dev (`precise-ibis-124`) com 0 erros.
- **Review independente:** 3 bloqueantes encontrados e corrigidos com TDD (migração de `announcements`, normalização de `audience` em `announcements`, projeção de `permissions` em `listScopedUsers`).

### Apps afetados (branch local `feat/gatekey-permissoes`, sem publicar)
- **MY·SHORT** (`encurtador`): SDK `0.3.0`, `permissions`, 39/39 testes verdes. Confirmado que `short:read`/`short:write` são escopos OAuth do servidor MCP próprio (no GateKey usa `links:read`/`links:write`).
- **Tucano** (`tucano-v2`): SDK `0.3.0`, `permissions`, 440/440 testes verdes.
- **Códice** (`codice`): SDK `0.3.0` em `vendor/`, `permissions`, 739/739 testes verdes.
- **Ohara** (`ohara`): SDK `0.3.0`, `permissions`, 118/118 testes verdes.
- **Ladrilho** (`cozinha`): SDK `0.3.0`, `permissions`, 82/82 testes verdes.
- **Antares** (`Antares`): SDK `0.3.0` em `vendor/`, `permissions`, 11/11 testes de auth/backend verdes (5 arquivos de testes de assets `.webp` falham na `main` por assets ausentes fora do escopo).
- **Rubrica** (`rubrica`): SDK vendorizado atualizado para `0.3.0`, `create-rubrica` atualizado para `permissions: []`, 1621/1621 testes verdes (`@rubrica/core`, `create-rubrica`, `@rubrica/mcp`).

## Fora / Próxima etapa (depende de ok explícito)
- Validação visual do painel em dev no navegador (Claude in Chrome indisponível nesta sessão).
- Virada em produção: merge na `main` do GateKey → `npx convex deploy` (`combative-horse-907`) → migração em prod → conferir schemas pelo MCP → publicar os 6 apps (Convex prod + Vercel, conta pessoal) e testar login + leitura/escrita em cada um.
- Publicação seguinte do GateKey removendo os campos legados (`scopes`, `modifiers`, `defaultScopes`) do schema.

## Dúvidas / Pontos de atenção
- Em `codice` e `Antares`, os SDKs `0.3.0` foram colocados em `vendor/` (`file:vendor/gatekey-*-0.3.0.tgz`) para funcionar sem depender de GitHub Release prévia; se preferir voltar para URL de Release após publicar `sdk-v0.3.0` no GitHub, basta trocar as duas linhas no `package.json`.
- Caso raro anotado na migração: app sem nenhum escopo com perfil que tinha `modifiers: []` passa a aceitar todas as permissões; conferir em prod no `dryRun` / MCP se existe algum app assim.
