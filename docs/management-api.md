# Management API

API REST para um app (client confidencial, ou app público com credencial de servidor) gerenciar, no próprio tenant, entidades, usuários (acesso, suspensão e convites), grants e notificações, como o painel do GateKey faz para aquele client. Decisões #9 e #23 de `docs/escopo-decisoes.md`.

Base: `https://auth.mmlo.app/t/<slug>/api/v1` (o mesmo prefixo `/t/<slug>/` do OIDC, ver `docs/oidc.md`).

## O que o app pode e não pode

- Pode: entidades do tenant; convites, grants e suspensão de usuários do **próprio client**; notificações para quem tem grant no **próprio client**.
- Nunca: criar clients ou mexer no accessSchema. `/clients*` e `/access-schema*` respondem `403 forbidden`.
- Um app não enxerga nem altera convites, grants, suspensões ou notificações de outro app, mesmo no mesmo tenant (o id de outro app responde `404`).
- Tudo que grava entra no audit log com ator = o client; convites, grants por usuário e suspensão levam `details.origin = "management_api"` (`details` sem segredo; o token de convite nunca sai pela API).

## Autenticação

1. O admin libera os escopos que o client pode pedir no campo `managementScopes` do client (painel ou `clients.update`). Escopo fora da lista abaixo é recusado. Vale para:
   - **client confidencial**: usa o próprio `client_secret`;
   - **app público (SPA)** com **credencial de servidor**: um segredo à parte, que só o backend do app guarda (nunca vai para o navegador). O login do app continua público (PKCE); a credencial serve só para `client_credentials`. Gerar ou trocar: MCP `clients_rotate_server_secret` (devolve o segredo uma única vez; sem `managementScopes`, libera `grants:read`) ou painel. Remover: `clients_remove_server_secret`, que corta o acesso à Management API na hora.
   App público sem credencial de servidor não recebe `managementScopes` (`MANAGEMENT_SCOPES_NOT_ALLOWED`) nem token `client_credentials` (`unauthorized_client`).
2. O app pede o token com `client_credentials` (no app público, `-u "$CLIENT_ID:$SERVER_SECRET"`); o token leva só `pedido ∩ managementScopes` (sem `scope` no pedido, leva todos os permitidos):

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
| `invites:write`       | convidar pessoas para o client e remover convites |
| `grants:read`         | listar grants de usuários no client             |
| `grants:write`        | conceder, trocar e revogar grants; suspender e reativar usuários no client |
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
| 409    | `duplicate_grant`, `exclusive_conflict`, `duplicate_invite`, `external_id_taken`, `entity_has_children`, `entity_in_use`, `invite_not_pending`, `last_holder` |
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

Usam o mesmo caminho do painel: o convite é do **tenant** (um e-mail por vez) e o acesso fica guardado por app. O app só enxerga e mexe no acesso pendente do **próprio client**.

### `POST /invites` — `invites:write`

Campos: `email`, `profile` (obrigatórios), `permissions`, `dimensions` (`[{"dimension":"loja","entityId":"..."}]`), `name` (opcional, aparece no convite). Validado contra o accessSchema do client **antes** de enviar qualquer e-mail. Responde `201` em dois casos:

- Já existe uma conta com esse e-mail (sem diferenciar maiúsculas) **neste tenant**: o grant é criado direto neste client, sem convite e sem e-mail. `409 exclusive_conflict` e `409 duplicate_grant` valem como em `POST /grants`.

```bash
curl -s -X POST -H "$AUTH" -H "Content-Type: application/json" $API/invites \
  -d '{"email":"ana@exemplo.com","profile":"gerente","permissions":["relatorios"]}'
# {"data":{"status":"granted","userId":"..."}}
```

- Não existe conta no tenant: cria o convite do tenant (o link sai por e-mail, via Resend) com o acesso pendente **só deste client**. O token **nunca** volta na resposta. `emailSent: false` = o envio falhou, o convite continua válido. Se o e-mail já tem convite aberto no tenant (por exemplo, criado pelo painel para outro app), o acesso deste client é somado a ele e nenhum e-mail novo é enviado (`emailSent: false`); se já há acesso pendente neste client, `409 duplicate_invite`.

```bash
curl -s -X POST -H "$AUTH" -H "Content-Type: application/json" $API/invites \
  -d '{"email":"nova@exemplo.com","profile":"gerente"}'
# {"data":{"status":"pending","id":"...","email":"nova@exemplo.com","profile":"gerente","expiresAt":1790000000000,"emailSent":true}}
```

No aceite (pelo link ou ao entrar num app do tenant), o grant é criado como no painel. O convite vale 7 dias.

Se o perfil tem `invite: { sender, purpose }` no accessSchema, o e-mail sai como "<sender> te convidou para <purpose>". Os dois textos aceitam `{dimension.<chave>.name}`, trocado pelo nome da entidade do acesso convidado (ex.: `"sender": "{dimension.unidade.name}"` → "Loja SP te convidou para…"). Só vale dimensão do próprio perfil; outro marcador, ou chave sem fechar, é recusado ao salvar (`INVALID_INVITE_TEXT`). Várias entidades na mesma dimensão saem separadas por vírgula, até 80 caracteres.

### `GET /invites?limit=&cursor=` — `invites:read`

Convites pendentes e dentro do prazo que têm acesso pendente para este client. Cada item: `id`, `email`, `profile` (o primeiro do acesso pendente), `expiresAt` e `grants` (a lista completa de acessos pendentes neste client).

```bash
curl -s -H "$AUTH" "$API/invites?limit=50"
# {"data":[{"id":"...","email":"nova@exemplo.com","profile":"gerente","expiresAt":1790000000000,"grants":[{"profile":"gerente","permissions":[],"dimensions":[]}]}],"nextCursor":null}
```

### `DELETE /invites/:id` — `invites:write`

Só vale para convite que tem acesso pendente neste client (senão `404`). Se mais nenhum app tem acesso pendente nele, o convite é revogado (`status: "revoked"`). Se outro app ainda tem, só o acesso deste client é removido e o convite segue válido (`status: "access_removed"`).

```bash
curl -s -X DELETE -H "$AUTH" $API/invites/$ID
# {"data":{"id":"...","status":"revoked"}}
```

## Grants (só do próprio client)

### `GET /grants?userId=&limit=&cursor=` — `grants:read`

Um item por usuário com os grants dele no client (`limit` conta usuários). `suspended` diz se a pessoa está suspensa **neste client** (ver `POST /users/:userId/suspend`). Com `userId`, devolve só aquele usuário (lista vazia se não tem grant aqui).

```bash
curl -s -H "$AUTH" "$API/grants?limit=50"
# {"data":[{"userId":"...","email":"ana@exemplo.com","suspended":false,"grants":[{"id":"...","profile":"gerente","permissions":["relatorios"],"dimensions":[]}]}],"nextCursor":null}
```

### `POST /grants` — `grants:write`

Campos: `userId`, `profile` (obrigatórios), `permissions`, `dimensions`. Mesmas regras do painel (perfil exclusivo, permissões aceitas pelo perfil e `requires`, dimensões, duplicado). Sobe o `gv` do usuário (o token dele renova no próximo refresh). Responde `201`.

```bash
curl -s -X POST -H "$AUTH" -H "Content-Type: application/json" $API/grants \
  -d '{"userId":"<id do usuário>","profile":"lojista","dimensions":[{"dimension":"loja","entityId":"<id da loja>"}]}'
```

### `PUT /grants/users/:userId` — `grants:write`

Troca **todos** os grants do usuário neste client de uma vez (a mesma operação do painel, "Acesso ao app"). Corpo: `{"grants":[{"profile":"...","permissions":[],"dimensions":[]}]}`; `[]` remove todo o acesso (derruba os refresh tokens dele neste client). Atômico: valida o conjunto final inteiro e, se algo falhar, nada muda. Responde `200` com `{userId, email, suspended, grants}`.

Erros: `404 not_found` (id inválido, usuário inexistente ou sem conta neste tenant), `400` (perfil, permissão ou dimensão fora do accessSchema), `409 exclusive_conflict`, `409 last_holder` (a troca deixaria um perfil `atLeastOne`, como `root`, sem nenhuma pessoa).

```bash
curl -s -X PUT -H "$AUTH" -H "Content-Type: application/json" $API/grants/users/$USER_ID \
  -d '{"grants":[{"profile":"gerente","permissions":["relatorios"]}]}'
# {"data":{"userId":"...","email":"ana@exemplo.com","suspended":false,"grants":[{"id":"...","profile":"gerente","permissions":["relatorios"],"dimensions":[]}]}}
```

### `DELETE /grants/:id` — `grants:write`

Revogar o último grant do usuário no client derruba os refresh tokens dele nesse client.

```bash
curl -s -X DELETE -H "$AUTH" $API/grants/$ID
# {"data":{"id":"...","deleted":true}}
```

## Suspensão (só no próprio client)

A pessoa mantém o acesso configurado, mas login e refresh são recusados **neste client** (nos outros apps nada muda). Só vale para quem tem ou já teve ligação com o client (grant, pedido de acesso ou suspensão); qualquer outro id responde `404`.

### `POST /users/:userId/suspend` — `grants:write`

Corpo opcional: `{"reason":"texto"}`. Idempotente. `409 last_holder` se a pessoa é o último titular ativo de um perfil `atLeastOne`.

```bash
curl -s -X POST -H "$AUTH" -H "Content-Type: application/json" $API/users/$USER_ID/suspend \
  -d '{"reason":"inadimplente"}'
# {"data":{"userId":"...","suspended":true}}
```

### `POST /users/:userId/reactivate` — `grants:write`

Idempotente.

```bash
curl -s -X POST -H "$AUTH" $API/users/$USER_ID/reactivate
# {"data":{"userId":"...","suspended":false}}
```

## Notificações (#23)

### `POST /notifications` — `notifications:write`

Campos: `title` (até 120), `body` (até 2000), `link` opcional (`https://...` ou caminho `/...`), `audience`:

- `{"kind":"all"}`: todos os usuários com grant no client.
- `{"kind":"users","userIds":["..."]}`: de 1 a 100 usuários; todos precisam ter grant no client (`400 user_without_grant` caso contrário, nada é gravado).
- `{"kind":"grants","profiles":["gerente"],"permissions":["relatorios"]}`: quem tem algum grant com um destes perfis **ou** permissões (ao menos um item; precisam existir no accessSchema).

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
