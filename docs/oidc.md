# GateKey v2 — OIDC / OAuth 2.1

Cada tenant tem um issuer próprio sob `<ISSUER_BASE_URL>/t/<slug>` (padrão `https://auth.mmlo.app/t/<slug>`).

## Endpoints por tenant

| Endpoint | Método | Caminho |
|---|---|---|
| Discovery | `GET` | `/t/<slug>/.well-known/openid-configuration` |
| JWKS | `GET` | `/t/<slug>/jwks` |
| Authorize | `GET` | `/t/<slug>/authorize` |
| Session (cookie SSO) | `POST` | `/t/<slug>/session` |
| Token | `POST` | `/t/<slug>/token` |
| UserInfo | `GET` / `POST` | `/t/<slug>/userinfo` |
| Logout (RP-initiated) | `GET` / `POST` | `/t/<slug>/logout` |
| Revoke (RFC 7009) | `POST` | `/t/<slug>/revoke` |

### Rewrite da Vercel (`auth.mmlo.app`)

Os endpoints vivem em HTTP actions do Convex (`https://<deployment>.convex.site/t/...`) e são publicados em `auth.mmlo.app` por rewrite:

```json
{
  "rewrites": [
    {
      "source": "/t/:path*",
      "destination": "https://<deployment>.convex.site/t/:path*"
    }
  ]
}
```

Defina `ISSUER_BASE_URL=https://auth.mmlo.app` e `SITE_URL=https://auth.mmlo.app` no deployment Convex para que o `iss` dos tokens bata exatamente com o `issuer` do `.well-known/openid-configuration`.

## Integração de SPA (Authorization Code + PKCE S256)

1. Gere `code_verifier` (43–128 chars aleatórios), `code_challenge = base64url(SHA-256(code_verifier))`, `state` e `nonce`.
2. Redirecione o navegador para:
   ```text
   https://auth.mmlo.app/t/<slug>/authorize
     ?response_type=code
     &client_id=<client_id>
     &redirect_uri=https://meu-app.mmlo.app/callback
     &scope=openid%20profile%20email
     &code_challenge=<code_challenge>
     &code_challenge_method=S256
     &state=<state>
     &nonce=<nonce>
   ```
3. Se não houver sessão SSO válida (ou faltar MFA/consentimento), o GateKey redireciona para `/login` ou `/consent` na SPA da central. Ao concluir, o GateKey aplica `resolveAccess` (`pending` → `/t/<slug>/acesso-pendente`, `denied` → `error=access_denied`) e, se permitido, emite um `handoffCode` de uso único (60 s, vinculado ao tenant e ao `redirect_uri` exato). A SPA envia apenas `handoffCode` por form `POST /t/<slug>/session`, que consome o código no servidor, grava o cookie `gk_sso` (`HttpOnly; Secure; SameSite=Lax; Path=/t/<slug>`) e redireciona (`303`) para `redirect_uri?code=...&state=...`. O `ssoToken` nunca passa pela SPA.
   - `redirect_uri` e `post_logout_redirect_uri` aceitam comparação exata ou curinga apenas no fim do path (`https://app.mmlo.app/*`, mesmo esquema, host e porta exatos).
   - Configure `webOrigins` no client (origens exatas e/ou `"+"` para derivar das `redirectUris`) para liberar CORS em `/token`, `/userinfo`, `/revoke` e `/logout`.
4. No callback, valide `state` e troque o `code` (uso único, 60 s) via `POST /t/<slug>/token` (`application/x-www-form-urlencoded`):
   ```text
   grant_type=authorization_code&client_id=<client_id>&redirect_uri=...&code=...&code_verifier=<code_verifier>
   ```
5. Resposta: `access_token` (JWT RS256, 5 min, `typ: at+jwt`, com `iss`, `aud`, `sub`, `jti`, `gv`, `access`, `roles`, `grants`, `profile` e as claims dos mappers do client), `id_token` (JWT RS256 com `nonce`) e `refresh_token` (opaco, rotativo de uso único). Formato exato, mappers e limite de 8 KB: [`token.md`](token.md).
6. Para renovar, envie `grant_type=refresh_token&client_id=<client_id>&refresh_token=<token>` em `POST /t/<slug>/token`. Reuso de um refresh já rotacionado revoga a família inteira.
7. Para sair: redirecione para `/t/<slug>/logout?client_id=<client_id>&post_logout_redirect_uri=<uri>&state=<state>`.

## Integração de CLI / Skill (Loopback RFC 8252)

1. Cadastre no client um `redirect_uri` loopback por IP literal, ex.: `http://127.0.0.1/callback` (`localhost` é recusado pela RFC 8252 §8.3).
2. No terminal, suba um servidor HTTP efêmero em `127.0.0.1:0` (porta livre escolhida pelo SO, ex. `54321`).
3. Abra o navegador em `/t/<slug>/authorize` passando `redirect_uri=http://127.0.0.1:54321/callback` + PKCE `S256` (`code_challenge` / `code_challenge_method=S256`). O GateKey aceita qualquer porta quando o path/host loopback coincide com o cadastrado.
4. Receba `code` e `state` no servidor local, troque por tokens em `POST /t/<slug>/token` usando a mesma `redirect_uri` (`http://127.0.0.1:54321/callback`) e encerre o servidor local.

## Integração máquina-a-máquina (`client_credentials`)

Para clients `confidential` (ex.: Management API), envie `POST /t/<slug>/token` com `Authorization: Basic base64(client_id:client_secret)` (ou `client_id`/`client_secret` no corpo):

```text
grant_type=client_credentials&scope=entities:write%20notifications:write
```

Retorna apenas `access_token` JWT (sem `refresh_token` nem `id_token`), com `iss` do tenant e `aud = client_id`.

## Back-Channel Logout (OIDC Back-Channel Logout 1.0, adaptado)

O discovery publica `backchannel_logout_supported: true` e `backchannel_logout_session_supported: false`.
Um client com `backchannelLogoutUri` recebe um `POST` (`application/x-www-form-urlencoded`,
`logout_token=<JWT>`) quando a pessoa perde o acesso a ele (suspensão, remoção do último grant,
bloqueio geral da conta). O `logout_token` é RS256 pelo mesmo JWKS, `typ: logout+jwt`, com `iss`,
`aud` (clientId), `sub`, `iat`, `exp` (2 min), `jti`, `events` e o claim extra `gv`; sem `nonce` e
sem `sid`. Entrega com até 3 tentativas (imediato, +30 s, +5 min) e registro no audit log
(`backchannel.sent` / `backchannel.failed`). O que o app faz com ele está em
[sdk.md](sdk.md), seção 13.

## Management API

O `client_credentials` emite o token da Management API (`/t/<slug>/api/v1/`). Escopos, endpoints e exemplos em `docs/management-api.md`.
