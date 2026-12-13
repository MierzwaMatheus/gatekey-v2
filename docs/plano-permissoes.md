# Plano: unificar escopos e modificadores em "permissões"

Decidido com o Matheus em 2026-12-13 (grill-me). Execução em outra sessão.

## Por quê

Escopo e modificador chegam iguais ao app (duas listas de strings no token). As diferenças eram só
três recursos de configuração, que não dependem de serem coisas separadas. Além disso, "escopo" já
nomeia os escopos OIDC (`openid`, `email`) e os da Management API (`grants:read`). Fica um conceito só:
**permissão** (`permissions`).

## Decisões

| # | Tema | Decisão |
|---|---|---|
| 1 | Nome | `permissions` (tela: "Permissões"). Escopos OIDC e `managementScopes` **não mudam**. |
| 2 | Recursos da permissão | `key`, `description`, `requires` (uma permissão exigida; cadeia `gestor → editor → homologacao`). |
| 3 | Perfil | Uma lista por perfil com duas marcações: **aceita** (`permissions`; vazia = aceita todas) e **vem marcada** (`defaultPermissions`, subconjunto das aceitas). |
| 4 | Grant | `permissions: string[]` no lugar de `scopes` + `modifiers`. Validação: aceita pelo perfil + `requires` satisfeito. |
| 5 | Virada | **Total, sem compatibilidade.** Token, userinfo, Management API, API de gestão delegada, MCP e SDK passam a falar só `permissions`. Aceita-se alguns minutos de apps fora do ar até atualizá-los. |
| 6 | Migração de dados | Escopos e modificadores do schema viram permissões com a mesma key (mesma key em ambos = uma só). `defaultScopes` → `defaultPermissions`; `profile.modifiers` → `permissions` (aceita). Perfil que não tinha `modifiers` passa a aceitar todas. Grants: `permissions = união(scopes, modifiers)`. Mesmo para convites pendentes, linhas de lote e pedidos de acesso pendentes. |
| 7 | Gestão delegada | Gestor só concede subconjunto das **próprias** permissões (hoje: scopes e modifiers separados). |
| 8 | SDK | `hasPermission(p)` substitui `hasScope`/`hasModifier`; `can({ permission })` substitui `scope`/`modifier`. Claims: `access.permissions` e `grants[].permissions`. |
| 9 | InSkills | Não usa o GateKey ainda: só migra o schema (`homologacao`, `editor → homologacao`, `gestor → editor`). Nada a coordenar. |

## Apps afetados (ficam fora do ar na virada até atualizar)

Todos leem a Management API (`grants:read`) com `grants[].scopes` em `convex/lib/gatekeyServer.ts`
(`row.grants.some((g) => g.scopes.includes(need))`) e/ou o token pelo SDK.

| App | Client | Permissões | Repo |
|---|---|---|---|
| MY·SHORT | `myshort` | `links:read`, `links:write` (MCP usa `short:read`: conferir) | `Programacao/Pessoais/encurtador` |
| Tucano | `tucano` | `tucano:read`, `tucano:write` | `Programacao/Pessoais/tucano-v2` |
| Códice | `codice` | `codice:read`, `codice:write` | `Programacao/Pessoais/codice` |
| Ohara | `ohara` | `ohara:read`, `ohara:write` | `Programacao/Pessoais/ohara` |
| Ladrilho | `ladrilho` | `ladrilho:read`, `ladrilho:estoque`, `ladrilho:cozinha` | localizar (talvez `~/orca/workspaces/cozinha`) |
| Antares | `antares` | `antares:read`, `antares:write` | localizar |

Não afetados (sem escopos nem modificadores): Portfólio, Oficina Ramirez, InTable, InSkills.
Rubrica (MCP) também importa o SDK: conferir se lê escopos.

Em cada app: trocar `g.scopes` por `g.permissions`, `hasScope` por `hasPermission`, atualizar a cópia
do SDK, rodar os testes e publicar (Convex prod + Vercel) com ok do Matheus.

## Ondas (TDD e microcommits, branch `feat/permissoes`)

1. **Regras** (`convex/lib/accessSchemaRules.ts`, `convex/schema/access.ts`): validador `permissions`
   com `requires`, perfil com `permissions`/`defaultPermissions`; testes de ciclo, chave repetida,
   `requires` inexistente, default fora do aceito. Schema temporariamente aceita os campos antigos
   como opcionais para a migração rodar.
2. **Grants e validação** (`convex/lib/grantInput.ts`, `grants.ts`, `invites.ts`, `tenantInvites.ts`,
   `bulkAccess.ts`, `delegatedScope.ts`, `delegatedUsers.ts`, `delegatedHttp.ts`).
3. **Token e APIs** (`convex/oidc/claims.ts`, `convex/oidc/store.ts`, `convex/management/router.ts`,
   `convex/mcp.ts`); atualizar `docs/token.md`, `docs/management-api.md`, `docs/mcp.md`, `docs/sdk.md`.
4. **SDK** (`packages/sdk-react/src/access.ts`, `GateKeyProvider.tsx`, `userManagement.ts`,
   `packages/sdk-convex/src/server.ts`) e rebuild do `dist`.
5. **Painel** (`apps/web/src/pages/admin/`: `accessSchemaBuilder.ts`, `AccessSchemaSection.tsx`,
   `AccessSchemaPreview.tsx`, `GrantFormFields.tsx`, `UserAppAccessCard.tsx`, `InvitesSection.tsx`,
   `PendingAccessSection.tsx`, `clientAccess/*`): uma seção "Permissões"; no perfil, colunas
   "aceita" e "vem marcada"; modelos prontos atualizados.
6. **Migração** (internalMutation idempotente em `convex/migrations/`): converte accessSchemas, grants,
   convites, pedidos pendentes e lotes; teste com dados no formato antigo. Depois, remover os campos
   antigos do schema numa segunda publicação.
7. **Fechamento**: `pnpm test`, `pnpm typecheck`, `pnpm lint`; resumo em `docs/entregas/permissoes.md`.

## Virada (com ok explícito do Matheus para produção)

1. Ler `CONVEX_DEPLOYMENT` do `.env.local` e avisar o deployment. Deploy em dev (`precise-ibis-124`), rodar a migração, testar no Claude in Chrome.
2. Deixar prontas (branch local, testes verdes) as atualizações dos 6 apps.
3. Merge na `main` do GateKey, `npx convex deploy` (prod `combative-horse-907`), rodar a migração em prod, conferir os schemas pelo MCP.
4. Publicar os 6 apps em seguida e testar login e uma ação de leitura e escrita em cada um.
5. Publicação seguinte do GateKey removendo os campos antigos do schema.

## Fora

- Mudar escopos OIDC ou `managementScopes`.
- `requires` com mais de uma permissão (fica para quando aparecer caso real).
