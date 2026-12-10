# GateKey v2 — formato do token e mappers (#12, #13)

Ponto único: `convex/oidc/claims.ts` (`buildAccessClaims`, `buildIdTokenClaims`,
`buildUserInfoClaims`). Validação dos mappers: `convex/lib/mappers.ts`. Emissão e limite de
tamanho: `convex/oidc/issueTokens.ts`.

## Access token (JWT RS256, `typ: at+jwt`)

### Claims de protocolo (intocáveis)

| Claim | Valor |
|---|---|
| `iss` | `<ISSUER_BASE_URL>/t/<slug>` |
| `aud` | `clientId` do client |
| `sub` | id do usuário |
| `iat`, `exp` | emissão e validade (padrão 5 min) |
| `jti` | id único do token |
| `scope` | escopos OAuth pedidos no `/authorize` |
| `gv` | versão dos grants do usuário no client (sobe a cada mudança de grant ou bloqueio). O token com `gv` menor que o do último aviso de back-channel é recusado pelo app (veja [sdk.md](sdk.md), seção 13) |

### Base fixa

| Bloco | Formato | Conteúdo |
|---|---|---|
| `access` | `{ profiles: string[], scopes: string[], modifiers: string[] }` | Resumo do que o usuário pode no client: união dos grants, sem repetição, em ordem alfabética. |
| `roles` | `string[]` | Perfis (igual a `access.profiles`). |
| `grants` | `Grant[]` | Lista estruturada, um item por grant. |
| `profile` | `{ email?, email_verified?, name?, picture? }` | Perfil do usuário. |

`Grant`:

```ts
{
  profile: string;            // perfil do accessSchema
  scopes: string[];           // escopos deste grant
  modifiers: string[];        // modificadores deste grant
  dimensions: {
    [dimension: string]: {
      id: string;             // externalId da entidade (o id que o app conhece) ou, sem ele, o id do GateKey
      type?: string;          // tipo da entidade (key do entityType)
      name?: string;          // nome da entidade
    };
  };
}
```

`profile`:

- `email` e `email_verified: true`: e-mail principal verificado (`lib/userEmails.ts`). Sem
  e-mail verificado, os dois ficam de fora.
- `name` e `picture`: nome e URL da foto das **preferências do usuário** (T15, `userPrefs`)
  que valem no client (`userPrefsMode`: `shared` e `off` usam as globais; `own` usa as do client e
  cai nas globais). Sem preferência, valem as chaves `name` e `picture` do `metadata` do
  `userProfiles`, se forem texto não vazio. O resto do `metadata` **não** vai ao token; use o
  mapper `userAttribute`. O `/userinfo` e o id_token (escopo `profile`) seguem a mesma regra.

### Exemplo (base fixa, sem mappers)

```json
{
  "iss": "https://auth.mmlo.app/t/mmlo",
  "aud": "gk_7Qm2xYp9LkT4vB8nR1sW",
  "sub": "k57a3d9f2e1b8c4h6j0m",
  "iat": 1765318800,
  "exp": 1765319100,
  "jti": "Xk2p9QzL7mN4vR8tY1wB3c",
  "scope": "openid profile email",
  "gv": 2,
  "access": {
    "profiles": ["gerente"],
    "scopes": ["pedidos:escrever", "pedidos:ler"],
    "modifiers": ["pode_estornar"]
  },
  "roles": ["gerente"],
  "grants": [
    {
      "profile": "gerente",
      "scopes": ["pedidos:escrever", "pedidos:ler"],
      "modifiers": ["pode_estornar"],
      "dimensions": { "unidade": { "id": "loja-sp", "type": "loja", "name": "Loja SP" } }
    },
    {
      "profile": "gerente",
      "scopes": ["pedidos:ler"],
      "modifiers": [],
      "dimensions": { "unidade": { "id": "jd7f2k9m4n1p8q3r", "type": "loja", "name": "Loja RJ" } }
    }
  ],
  "profile": {
    "email": "alice@mmlo.app",
    "email_verified": true,
    "name": "Alice Souza",
    "picture": "https://cdn.mmlo.app/alice.png"
  }
}
```

## id_token e `/userinfo`

- **id_token** (com escopo `openid`): `iss`, `aud`, `sub`, `iat`, `exp`, `auth_time` e `nonce`
  (no login), `email` + `email_verified` com escopo `email`, `name` + `picture` com escopo
  `profile`. Mais as claims dos mappers com alvo `id_token`.
- **`/userinfo`**: `sub` e as mesmas claims de perfil, conforme os escopos do access token, mais
  as dos mappers com alvo `userinfo`. (Até a T9 o `/userinfo` devolvia o `metadata` inteiro em
  `profile`; agora devolve as claims padrão do OIDC.)

## Mappers declarativos (#13)

Lista guardada no client (`clients.mappers`), validada ao criar/editar o client e aplicada
**em ordem** sobre a base. Cada mapper pode ter `targets`: lista com `access_token`,
`id_token` e/ou `userinfo`. Sem `targets`, vale só no access token.

Nomes de claim aceitam níveis separados por ponto (`app.plano` vira `{ "app": { "plano": … } }`).
Cada nível: letras, números e `_ - : / $`; até 64 caracteres no total.

| `kind` | Campos | Efeito |
|---|---|---|
| `block` | `block` (`access`, `roles`, `grants`, `profile`), `enabled` | Liga/desliga um bloco da base. No access token todos começam ligados; no id_token e no `/userinfo`, `enabled: true` acrescenta o bloco. |
| `rename` | `from`, `to` | Move a claim (inclusive aninhada, ex. `access.scopes` → `app.escopos`). Origem ausente: nada muda. |
| `flattenGrants` | `claim`, `template` | Achata os grants num array de strings pelo molde. Marcadores: `{profile}`, `{dimension.<chave>}` (= `id`), `{dimension.<chave>.id}`, `.externalId`, `.name`, `.type`. Grant que não preenche todos os marcadores fica de fora; valores repetidos aparecem uma vez. |
| `fixedClaim` | `claim`, `value` | Claim com valor fixo (qualquer JSON, até 2 KB). |
| `userAttribute` | `claim`, `path` | Copia um valor do `metadata` livre do usuário. `path` começa com `metadata.` (ex. `metadata.departamento`, `metadata.empresa.cnpj`). Valor ausente: a claim não aparece. |
| `preset` | `preset: "keycloak"` | Acrescenta `realm_access.roles` e `resource_access.<clientId>.roles` (= perfis), `preferred_username` e `email` (e-mail principal verificado) e `email_verified`. |

### Claims intocáveis

`gv`, `iss`, `aud`, `sub`, `exp`, `iat`, `jti`, `nbf`, `nonce`, `auth_time`, `scope`, `azp`,
`client_credentials` e `gk_truncated`. Mapper que cria, renomeia ou sobrescreve uma delas (ou
algo dentro dela, ex. `gv.x`) é recusado ao salvar o client (`RESERVED_CLAIM`) e, se estiver
gravado por outro caminho, ignorado na emissão.

### Validação (erros ao criar/editar o client)

Erro `INVALID_MAPPER` ou `RESERVED_CLAIM`, com a posição e o tipo do mapper, ex.:

- `Mapper 1 (fixedClaim): a claim "iat" é intocável.`
- `Mapper 2 (flattenGrants): molde "{perfil}": marcador {perfil} desconhecido. Use {profile}, {dimension.<chave>} ou {dimension.<chave>.<id|externalId|name|type>}.`
- `Mapper 1 (userAttribute): caminho "departamento" inválido: use "metadata.<campo>" (ex.: metadata.departamento).`

Também recusa: mais de 50 mappers, `targets` vazio ou repetido, `rename` com origem igual ao
destino, molde sem marcador ou com chave sem fechar, `fixedClaim` sem valor ou acima de 2 KB.
O molde não é conferido contra o accessSchema (que pode mudar depois): dimensão que não existe
só não gera valores.

### Exemplo de configuração

```json
[
  { "kind": "preset", "preset": "keycloak" },
  { "kind": "flattenGrants", "claim": "unidades", "template": "{profile}:{dimension.unidade}" },
  { "kind": "userAttribute", "claim": "departamento", "path": "metadata.departamento" },
  { "kind": "fixedClaim", "claim": "tenant", "value": "mmlo" },
  { "kind": "rename", "from": "grants", "to": "acessos" },
  { "kind": "block", "block": "roles", "enabled": true, "targets": ["id_token"] }
]
```

Access token resultante (além das claims de protocolo e de `gv`, `access`, `roles`, `profile`
iguais ao exemplo acima; `grants` passa a se chamar `acessos`):

```json
{
  "acessos": [ "…os mesmos itens de grants…" ],
  "realm_access": { "roles": ["gerente"] },
  "resource_access": { "gk_7Qm2xYp9LkT4vB8nR1sW": { "roles": ["gerente"] } },
  "preferred_username": "alice@mmlo.app",
  "email": "alice@mmlo.app",
  "email_verified": true,
  "unidades": ["gerente:loja-sp", "gerente:jd7f2k9m4n1p8q3r"],
  "departamento": "financeiro",
  "tenant": "mmlo"
}
```

O teste de ponta a ponta `convex/oidc/mappers.test.ts` ("token final com base fixa, mappers e
preset Keycloak") confere exatamente esse token.

## Limite de tamanho (8 KB)

`TOKEN_SIZE_LIMIT_BYTES = 8192`, medido no JWT assinado. Se o access token passar disso:

1. emite o nível `reduced`: protocolo + `gv` + `access` + `gk_truncated: true` (sem `roles`,
   `grants`, `profile` nem mappers);
2. se ainda passar, o nível `minimal`: protocolo + `gv` + `gk_truncated: true`.

O id_token acima do limite sai sem os mappers, com `gk_truncated: true`. Cada corte grava
`oidc.token_truncated` no audit log (`details`: `token`, `size` original, `limit`, `level`).
O app que receber `gk_truncated` não deve contar com as claims dos mappers: pode buscá-las no
`/userinfo` (mappers e blocos com alvo `userinfo`) ou o admin reduz a config do client.
