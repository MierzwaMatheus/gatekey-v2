# Management API

API REST para um app (client confidencial) gerenciar, no próprio tenant, entidades, convites, grants e notificações. Decisões #9 e #23 de `docs/escopo-decisoes.md`.

Base: `https://auth.mmlo.app/t/<slug>/api/v1` (o mesmo prefixo `/t/<slug>/` do OIDC, ver `docs/oidc.md`).

## O que o app pode e não pode

- Pode: entidades do tenant, convites e grants do **próprio client**, notificações para quem tem grant no **próprio client**.
- Nunca: criar clients ou mexer no accessSchema. `/clients*` e `/access-schema*` respondem `403 forbidden`.
- Um app não enxerga nem altera convites, grants ou notificações de outro app, mesmo no mesmo tenant (o id de outro app responde `404`).
- Tudo que grava entra no audit log com ator = o client (`details` sem segredo; o token de convite nunca sai pela API).

## Autenticação

1. O admin libera os escopos que o client pode pedir no campo `managementScopes` do client (painel ou `clients.update`). Só client confidencial; escopo fora da lista abaixo é recusado.
2. O app pede o token com `client_credentials`; o token leva só `pedido ∩ managementScopes` (sem `scope` no pedido, leva todos os permitidos):

```bash
curl -s -X POST https://auth.mmlo.app/t/mmlo/token \
  -u "$CLIENT_ID:$CLIENT_SECRET" \
  -d grant_type=client_credentials \
  -d "scope=entities:read grants:write"
# {"access_token":"eyJ...","token_type":"Bearer","expires_in":300,"scope":"entities:read grants:write"}
```

3. Toda chamada vai com `Authorization: Bearer <access_token>`.

O servidor confere assinatura (chaveiro), `iss` = issuer do tenant da URL, `aud` = client do tenant, `exp`, que o token é de client (`client_credentials`, não de usuário) e que o client não está desativado. O escopo vale pelo que o token traz **e** pelo que o client ainda tem em `managementScopes` (tirar a permissão corta na hora, sem esperar o token vencer).

| Escopo                | Permite                                         |
| --------------------- | ----------------------------------------------- |
| `entities:read`       | listar/ver entidades e tipos de entidade        |
| `entities:write`      | criar, editar e apagar entidades                |
| `invites:read`        | listar convites pendentes do client             |
| `invites:write`       | criar e revogar convites do client              |
| `grants:read`         | listar grants de usuários no client             |
| `grants:write`        | conceder e revogar grants no client             |
| `notifications:write` | notificar usuários que têm grant no client      |

Rate limit: `management_api.client`, 300 chamadas por minuto por client. Estourou: `429` com `Retry-After`.

## Formato

- JSON em tudo. Sucesso: `{ "data": ... }`. Listas: `{ "data": [...], "nextCursor": "..." | null }`.
- Paginação por cursor: `?limit=` (1 a 100, padrão 50) e `?cursor=<nextCursor>`. `nextCursor: null` = acabou.
- Erro: `{ "error": "<codigo_em_minusculas>", "message": "texto" }`.

| Status | `error` (exemplos)                                                                    |
| ------ | ------------------------------------------------------------------------------------- |
| 400    | `invalid_request`, `unknown_profile`, `missing_dimension`, `user_without_grant`, ...  |
| 401    | `unauthorized` (sem token, token inválido, expirado, de outro tenant, client desativado) |
| 403    | `insufficient_scope`, `forbidden` (token de usuário; `/clients`, `/access-schema`)    |
| 404    | `not_found`                                                                           |
| 405    | `method_not_allowed` (com `Allow`)                                                    |
| 409    | `duplicate_grant`, `exclusive_conflict`, `duplicate_invite`, `external_id_taken`, `entity_has_children`, `entity_in_use`, `invite_not_pending` |
| 429    | `rate_limited`                                                                        |

Nos exemplos: `API=https://auth.mmlo.app/t/mmlo/api/v1` e `AUTH="Authorization: Bearer $TOKEN"`.

## Entidades (do tenant)

### `GET /entity-types` — `entities:read`

```bash
curl -s -H "$AUTH" $API/entity-types
# {"data":[{"key":"regional","name":"Regional"},{"key":"loja","name":"Loja"}],"nextCursor":null}
```

Os tipos são criados pelo admin; o app não cria tipos.

### `GET /entities?type=&limit=&cursor=` — `entities:read`

```bash
curl -s -H "$AUTH" "$API/entities?type=loja&limit=20"
# {"data":[{"id":"...","type":"loja","name":"Loja 1","parentId":"...","externalId":"L001"}],"nextCursor":null}
```

### `POST /entities` — `entities:write`

Campos: `type` e `name` (obrigatórios), `parentId`, `externalId` (único por tenant e tipo). Responde `201`.

```bash
curl -s -X POST -H "$AUTH" -H "Content-Type: application/json" $API/entities \
  -d '{"type":"loja","name":"Loja 1","parentId":"<id da regional>","externalId":"L001"}'
```

### `GET /entities/:id` — `entities:read`

```bash
curl -s -H "$AUTH" $API/entities/$ID
```

### `PATCH /entities/:id` — `entities:write`

Campos opcionais: `name`, `parentId`, `externalId`; `null` limpa pai/externalId. O tipo não muda. Recusa ciclo na hierarquia.

```bash
curl -s -X PATCH -H "$AUTH" -H "Content-Type: application/json" $API/entities/$ID \
  -d '{"name":"Loja Centro","externalId":null}'
```

### `DELETE /entities/:id` — `entities:write`

`409 entity_has_children` se tem filhas; `409 entity_in_use` se algum grant ou convite pendente usa a entidade.

```bash
curl -s -X DELETE -H "$AUTH" $API/entities/$ID
# {"data":{"id":"...","deleted":true}}
```

## Convites (só do próprio client)

### `POST /invites` — `invites:write`

Campos: `email`, `profile` (obrigatórios), `scopes`, `modifiers`, `dimensions` (`[{"dimension":"loja","entityId":"..."}]`), `expiresInSec` (1 h a 30 dias, padrão 7 dias). Validado contra o accessSchema do client. O link vai por e-mail para o convidado; o token **não** volta na resposta. `emailSent: false` = o envio falhou, o convite continua válido. Responde `201`.

```bash
curl -s -X POST -H "$AUTH" -H "Content-Type: application/json" $API/invites \
  -d '{"email":"ana@exemplo.com","profile":"gerente","scopes":["relatorios"]}'
# {"data":{"id":"...","email":"ana@exemplo.com","profile":"gerente","scopes":["relatorios"],"modifiers":[],"dimensions":[],"status":"pending","expiresAt":1790000000000,"emailSent":true}}
```

### `GET /invites?limit=&cursor=` — `invites:read`

Convites pendentes e dentro do prazo do client.

```bash
curl -s -H "$AUTH" "$API/invites?limit=50"
```

### `DELETE /invites/:id` — `invites:write`

```bash
curl -s -X DELETE -H "$AUTH" $API/invites/$ID
# {"data":{"id":"...","status":"revoked"}}
```

## Grants (só do próprio client)

### `GET /grants?userId=&limit=&cursor=` — `grants:read`

Um item por usuário com os grants dele no client (`limit` conta usuários). Com `userId`, devolve só aquele usuário (lista vazia se não tem grant aqui).

```bash
curl -s -H "$AUTH" "$API/grants?limit=50"
# {"data":[{"userId":"...","email":"ana@exemplo.com","grants":[{"id":"...","profile":"gerente","scopes":["relatorios"],"modifiers":[],"dimensions":[]}]}],"nextCursor":null}
```

### `POST /grants` — `grants:write`

Campos: `userId`, `profile` (obrigatórios), `scopes`, `modifiers`, `dimensions`. Mesmas regras do painel (perfil exclusivo, dimensões, duplicado). Sobe o `gv` do usuário (o token dele renova no próximo refresh). Responde `201`.

```bash
curl -s -X POST -H "$AUTH" -H "Content-Type: application/json" $API/grants \
  -d '{"userId":"<id do usuário>","profile":"lojista","dimensions":[{"dimension":"loja","entityId":"<id da loja>"}]}'
```

### `DELETE /grants/:id` — `grants:write`

Revogar o último grant do usuário no client derruba os refresh tokens dele nesse client.

```bash
curl -s -X DELETE -H "$AUTH" $API/grants/$ID
# {"data":{"id":"...","deleted":true}}
```

## Notificações (#23)

### `POST /notifications` — `notifications:write`

Campos: `title` (até 120), `body` (até 2000), `link` opcional (`https://...` ou caminho `/...`), `audience`:

- `{"kind":"all"}`: todos os usuários com grant no client.
- `{"kind":"users","userIds":["..."]}`: de 1 a 100 usuários; todos precisam ter grant no client (`400 user_without_grant` caso contrário, nada é gravado).
- `{"kind":"grants","profiles":["gerente"],"scopes":["relatorios"]}`: quem tem algum grant com um destes perfis **ou** escopos (ao menos um item; precisam existir no accessSchema).

A notificação guarda o app de origem (o client do token) e o público como regra; quem ganhar grant depois também a vê (resolvido na leitura, T15). Responde `201` com `recipientCount` (quantos usuários se encaixam agora).

```bash
curl -s -X POST -H "$AUTH" -H "Content-Type: application/json" $API/notifications \
  -d '{"title":"Manutenção","body":"Fora do ar às 22h.","link":"/avisos","audience":{"kind":"grants","profiles":["gerente"]}}'
# {"data":{"id":"...","recipientCount":3}}
```

## Leitura das notificações (T15)

Tabelas em `convex/schema/notifications.ts`:

- `notifications`: `tenantId`, `clientId` (app de origem), `title`, `body`, `link?`, `audience`, `createdAt`, `createdBy`. Índice `by_client_createdAt`.
- `notificationReads`: uma linha por (usuário, notificação) lida. Índices `by_user_notification` e `by_user_client`.
- `userMatchesAudience(audience, userId, grantsDoUsuarioNoClient)` em `convex/lib/notificationAudience.ts` é a regra única de "esta notificação é para este usuário".
- Leitura sugerida: para cada client em que o usuário tem grant, ler `notifications` por `by_client_createdAt` (mais recentes), filtrar com `userMatchesAudience` e cruzar com `notificationReads`.

A leitura foi entregue na T15: funções `sdk.notifications.*` (ver `docs/sdk.md`, seção
"Preferências, novidades e notificações") e componente `NotificationBell` do `@gatekey/react`. O
painel (`/admin/novidades`) e o MCP (`notifications_send`) usam o mesmo `internal.notifications.create`.
