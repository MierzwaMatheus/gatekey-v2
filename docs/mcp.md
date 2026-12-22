# Servidor MCP do Root (`/mcp`)

O GateKey expõe um servidor MCP completo para administração via `@convex-dev/mcp` (Streamable HTTP + OAuth 2.1 próprio), permitindo que agentes de IA executem todas as operações do painel `/admin` com a autorização do usuário autenticado.

## Como conectar

### 1. URL do servidor MCP

- **Convex HTTP Actions:** `https://<deployment>.convex.site/mcp`
- **Domínio customizado (quando configurado com rewrite):** `https://auth.mmlo.app/mcp`

### 2. Autenticação (OAuth 2.1 próprio do GateKey)

O `@convex-dev/mcp` expõe os endpoints OAuth 2.1 na raiz do deployment:

- Discovery (RFC 9728 / RFC 8414):
  - `GET /.well-known/oauth-protected-resource`
  - `GET /.well-known/oauth-authorization-server`
- Registro dinâmico (RFC 7591), autorização PKCE, token e revogação:
  - `POST /mcp/oauth/register`
  - `GET /mcp/oauth/authorize` (redireciona para `${SITE_URL}/connect?request=<id>`)
  - `POST /mcp/oauth/token`
  - `POST /mcp/oauth/revoke`

O GateKey é o próprio provedor: `getUserId` resolve o usuário pelo `getVerifiedUserId` do Convex Auth (`convex/authSession.ts`), exigindo sessão ativa **e sem MFA pendente** (`pending` / `enroll_required` são recusados).

#### Escopos OAuth

- `admin:read` — consultar tenants, clients, accessSchema, entidades, grants, convites, acessos pendentes, audit log e chaves de assinatura.
- `admin:write` — criar e alterar tenants, clients, accessSchema, entidades, grants, convites, acessos pendentes e retenção do audit log.

Quando o cliente OAuth não solicita escopos específicos, a conexão recebe todos os escopos.

#### Conexão via API Key pessoal (CLI)

Usuários autenticados podem gerar uma API key pessoal via `api.mcp.createApiKey` e conectar diretamente:

```sh
claude mcp add --transport http gatekey https://<deployment>.convex.site/mcp \
  --header "Authorization: Bearer <apiKey>"
```

## Auditoria e segurança

- Toda chamada de escrita grava no `auditLog` com `actor: { type: "user", userId }` e `details.origin = "mcp"`.
- A autorização segue exatamente as regras de `convex/admin/auth.ts` (super admin ou admin do tenant).
- Operações que revogam ou recusam exigem `confirm: true`.
- `clients_list` omite `secretHash` (expõe apenas `hasSecret`); o `secret` em claro só é retornado em `clients_create` (para clients `confidential`) e `clients_rotate_secret`.
- `keys_list` retorna apenas metadados das chaves de assinatura (nunca a chave privada).

## Catálogo de tools (63)

### Minhas sessões

| Tool | Escopo | Autorização | Descrição |
|---|---|---|---|
| `me_list_sessions` | `account` | Usuário verificado | Onde a conta está conectada: aparelho, método, datas e `temporaryUntil` (sessão temporária). |
| `me_revoke_session` | `account` | Usuário verificado | Encerra uma das próprias sessões, no GateKey e nos apps. **Exige `confirm: true`.** |

Liberar login e dar mais tempo a uma sessão ficam só no celular, porque pedem a digital. Uma sessão temporária não cria conexão MCP nova.

### Tenants

| Tool | Escopo | Autorização | Descrição |
|---|---|---|---|
| `tenants_me` | `admin:read` | Usuário verificado | Retorna `{ userId, isSuperAdmin }` do usuário autenticado. |
| `tenants_list` | `admin:read` | Usuário verificado | Lista os tenants que o usuário administra (super admin vê todos). |
| `tenants_create` | `admin:write` | Super admin | Cria um novo tenant (`slug`, `name`, `branding?`, `mfaPolicy?`, `sessionDefaults?`). |
| `tenants_update` | `admin:write` | Admin do tenant | Atualiza `name`, `branding`, `mfaPolicy` ou `sessionDefaults` de um tenant. |

### Clients

| Tool | Escopo | Autorização | Descrição |
|---|---|---|---|
| `clients_list` | `admin:read` | Admin do tenant | Lista clients do tenant omitindo `secretHash` (expõe `hasSecret`). |
| `clients_create` | `admin:write` | Admin do tenant | Cria um client OIDC/OAuth. Para `confidential`, retorna `secret` uma única vez. Aceita `managementScopes` opcional (escopos da [Management API](management-api.md) que o app pode pedir; validados). |
| `clients_update` | `admin:write` | Admin do client | Atualiza nome, `redirectUris`, `postLogoutRedirectUris`, `signupMode`, `defaultProfile`, `userPrefsMode`, `session`, `mappers`, `branding`, `backchannelLogoutUri` (`null` remove), `backchannelOnGrantChange` (avisa também a troca de grants; veja [sdk.md](sdk.md), seção 13), `managementScopes` (substitui a lista; validados) ou `disabled`. |
| `clients_rotate_secret` | `admin:write` | Admin do client | Rotaciona o secret de um client confidencial, retornando o novo `secret` uma única vez. **Exige `confirm: true`.** |
| `clients_rotate_server_secret` | `admin:write` | Admin do client | Gera ou troca a credencial de servidor de um app público (SPA), para o backend dele usar `client_credentials` e a [Management API](management-api.md). Aceita `managementScopes` (padrão `["grants:read"]`). Invalida a anterior e retorna o `secret` uma única vez. **Exige `confirm: true`.** |
| `clients_remove_server_secret` | `admin:write` | Admin do client | Remove a credencial de servidor de um app público; o backend dele perde o acesso à Management API. **Exige `confirm: true`.** |

### Access Schema

| Tool | Escopo | Autorização | Descrição |
|---|---|---|---|
| `access_schema_get` | `admin:read` | Admin do client | Consulta o `accessSchema` atual de um client. |
| `access_schema_set` | `admin:write` | Admin do client | Define ou atualiza perfis (`permissions?`, `defaultPermissions?`), permissões (`key`, `description?`, `requires?`) e dimensões do `accessSchema` de um client. |

### Entidades

| Tool | Escopo | Autorização | Descrição |
|---|---|---|---|
| `entities_list_types` | `admin:read` | Admin do tenant | Lista tipos de entidade configurados no tenant. |
| `entities_create_type` | `admin:write` | Admin do tenant | Cria um tipo de entidade (`key`, `name`). |
| `entities_list_by_type` | `admin:read` | Admin do tenant | Lista entidades de um tipo no tenant. |
| `entities_list_all` | `admin:read` | Admin do tenant | Lista todas as entidades do tenant (todos os tipos e `parentId`). |
| `entities_create` | `admin:write` | Admin do tenant | Cria uma entidade (`type`, `name`, `parentId?`, `externalId?`). |
| `entities_update` | `admin:write` | Admin do tenant | Atualiza `name`, `parentId` ou `externalId` (`null` limpa). |
| `entities_remove` | `admin:write` | Admin do tenant | Remove entidade sem filhos nem grants/convites vinculados. **Exige `confirm: true`.** |

### Usuários e Grants

| Tool | Escopo | Autorização | Descrição |
|---|---|---|---|
| `grants_list_users` | `admin:read` | Admin do client | Lista usuários com grants no client (paginado via `numItems?`, `cursor?`). |
| `grants_grant` | `admin:write` | Admin do client | Concede um grant (`profile`, `permissions?`, `dimensions?`) a um usuário. |
| `grants_revoke` | `admin:write` | Admin do tenant | Revoga um grant pelo ID (derruba refresh tokens se for o último). **Exige `confirm: true`.** |

### Acesso em lote

Libera ou revoga o acesso de até 200 pessoas num app de uma vez, igual à tela `/admin/clients/:id/acessos`. Tudo ou nada: se uma linha falha (`BULK_LINE`, com o índice da linha), nada é gravado. A auditoria registra cada grant com `source: "bulk"` e o `batchId` do lote.

| Tool | Escopo | Autorização | Descrição |
|---|---|---|---|
| `access_bulk_list` | `admin:read` | Admin do client | Quem tem acesso ao app: uma linha por grant, usuários e convidados. |
| `access_bulk_preview_add` | `admin:read` | Admin do client | Prévia por linha (`target` userId ou inviteId, `grant`, `mode` add\|replace): `ok`, `duplicate`, `exclusive_conflict`, `suspended` ou `invalid`. |
| `access_bulk_add` | `admin:write` | Admin do client | Soma o grant de cada linha ao que a pessoa já tem (`replace` fica só com ele). **Exige `confirm: true`.** |
| `access_bulk_preview_revoke` | `admin:read` | Admin do client | Por pessoa: grants que saem, que ficam e se perde todo o acesso; erros como `LAST_HOLDER`. |
| `access_bulk_revoke` | `admin:write` | Admin do client | Revoga vários grants (`grantId`, ou `inviteId` + `grantKey`). **Exige `confirm: true`.** |

### Convites

| Tool | Escopo | Autorização | Descrição |
|---|---|---|---|
| `invites_list_pending` | `admin:read` | Admin do client | Lista convites pendentes no prazo de um client (paginado). |
| `invites_send` | `admin:write` | Admin do client | Cria e envia convite por e-mail; retorna `{ inviteId, token, emailSent }`. |
| `invites_revoke` | `admin:write` | Admin do tenant | Revoga um convite pendente pelo ID. **Exige `confirm: true`.** |

### Acessos Pendentes

| Tool | Escopo | Autorização | Descrição |
|---|---|---|---|
| `access_list_pending` | `admin:read` | Admin do client | Lista solicitações de acesso pendentes num client (paginado). |
| `access_approve` | `admin:write` | Admin do tenant | Aprova uma solicitação de acesso concedendo o grant informado. |
| `access_reject` | `admin:write` | Admin do tenant | Recusa uma solicitação de acesso pendente (`reason?`). **Exige `confirm: true`.** |

### Audit Log e Retenção

| Tool | Escopo | Autorização | Descrição |
|---|---|---|---|
| `audit_search` | `admin:read` | Admin do tenant | Busca entradas no audit log do tenant com filtros (`action?`, `actor?`, `clientId?`, `from?`, `to?`, paginado). |
| `audit_get_retention_days` | `admin:read` | Super admin | Consulta a retenção global do audit log em dias. |
| `audit_set_retention_days` | `admin:write` | Super admin | Define a retenção global do audit log em dias (`days >= 1`). |

### Chaves de Assinatura

| Tool | Escopo | Autorização | Descrição |
|---|---|---|---|
| `keys_list` | `admin:read` | Super admin | Lista apenas os metadados das chaves JWT/JWKS (`kid`, `alg`, `status`, timestamps). |

### Novidades e notificações (T15)

| Tool | Escopo | Autorização | Descrição |
|---|---|---|---|
| `announcements_list` | `admin:read` | Admin do tenant do client | Lista as novidades (WhatsNew) do client, inclusive vencidas, com URLs das imagens. |
| `announcements_create` | `admin:write` | Admin do tenant do client | Publica novidade (`title`, `description`, `link?`, `audience`, `expiresAt?` ou `expiresInDays?`, padrão 30 dias). Imagens só pelo painel. |
| `announcements_update` | `admin:write` | Admin do tenant do client | Substitui título, descrição, link, público e prazo; mantém as imagens. |
| `announcements_remove` | `admin:write` | Admin do tenant do client | Apaga a novidade, as imagens e as leituras. Exige `confirm: true`. |
| `notifications_list` | `admin:read` | Admin do tenant do client | Notificações do client (painel, MCP ou Management API), mais novas primeiro. |
| `notifications_send` | `admin:write` | Admin do tenant do client | Envia notificação (`title`, `body`, `link?`, `audience`). |

`audience`: `{"kind":"all"}` (todos com grant no client), `{"kind":"users","userIds":[...]}` (todos
precisam ter grant) ou `{"kind":"grants","profiles":[...],"permissions":[...]}` (qualquer perfil ou permissão).
