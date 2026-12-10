# Entrega — Correções de segurança (auditoria)

## Feito

1. **Login CSRF / fixação de sessão SSO (`POST /t/<slug>/session`)**
   - `completeAuthorization` aceita `browserBinding` e grava o hash SHA-256 (`browserBindingHash`) em `oidcSessionHandoffs`.
   - `handleCreateSsoSession` exige `Origin` igual à origem do GateKey (`SITE_URL` / `ISSUER_BASE_URL`), recusa `Sec-Fetch-Site` diferente de `same-origin` (HTTP 403), exige o cookie de vínculo do navegador (`__Host-gk_handoff` em HTTPS; `gk_handoff` apenas em HTTP local) e limpa o cookie após o consumo.
   - `consumeSessionHandoff` valida `browserBindingHash` antes de emitir `gk_sso`.
   - A SPA (`apps/web/src/lib/oidcFlow.ts`, `LoginPage.tsx`, `ConsentPage.tsx`) gera o nonce de navegador, grava o cookie e envia `browserBinding` ao concluir a autorização.

2. **Revogação de refresh tokens e SSO ao encerrar sessão / trocar senha**
   - `consumeAuthCode` e `rotateRefreshToken` conferem `components.auth.public.getSession({ sessionId })`; se a sessão não existir mais, falham com `invalid_grant` (e `rotateRefreshToken` revoga toda a família com `reason: "session_ended"`).
   - `account/sessions.ts` (`revoke` e `signOutAll`) revogam também `oidcRefreshTokens` e `oidcSsoSessions` ligados às sessões encerradas pelo índice `by_sessionId`.

3. **`prompt=login` e `auth_time` real**
   - `getAuthSession` expõe `authenticatedAt` a partir da criação real da sessão (`authSessionStates.createdAt`).
   - `getAuthRequest` calcula `requiresReauth` quando `prompt=login` e a sessão atual foi criada antes de `auth_request.createdAt`; `completeAuthorization` recusa com `LOGIN_REQUIRED` nesse caso e grava `authTime = Math.floor(session.authenticatedAt / 1000)` (também aplicado em `validateSsoForAuthorize`).
   - `LoginPage.tsx` não auto-completa o fluxo OIDC quando `requiresReauth` é verdadeiro, mantendo o formulário de login visível.

4. **SSRF cego em `backchannelLogoutUri`**
   - `assertBackchannelLogoutUri` / `isValidBackchannelLogoutUri` (`convex/lib/redirectUris.ts`) exige apenas `https:` e recusa `localhost`, `*.localhost`, IPv4 privado/loopback/link-local/metadata/unspecified (`127/8`, `10/8`, `172.16/12`, `192.168/16`, `169.254/16`, `0/8`) e IPv6 (`::`, `::1`, `fc00::/7`, `fe80::/10` e IPv4-mapped `::ffff:0:0/96`), sem alterar a validação de `redirect_uri` de login.
   - `convex/backchannel.ts` revalida a URI antes do envio e grava no audit log apenas `outcome: "ok" | "failed"` (sem código HTTP nem detalhe de erro).

5. **Validação de `state` antes de confiar em `error` / `error_description` (`@gatekey/react`)**
   - `GateKeyClient.handleCallback` confere a transação pendente e o `state` antes de aceitar `error` ou `error_description` da URL.
   - `GateKeyError` carrega `stateVerified` (padrão `false`); `describeGateKeyError` só usa `error_description` em `access_denied` quando `stateVerified === true`, caso contrário usa a frase fixa do mapa.
   - `packages/sdk-react/README.md` atualizado para refletir o comportamento.

6. **Open redirect em link de notificação**
   - `assertText` (`convex/notifications.ts`) recusa barra invertida (`\`) e valida que caminhos relativos mantêm `new URL(link, "https://x.invalid").origin === "https://x.invalid"`.

7. **Posse de `storageId` em `setPhoto` / `removePhoto`**
   - Nova tabela `storageOwners` e índice `by_photoStorageId` em `convex/schema/userPrefs.ts`.
   - `setPhoto` recusa (`FORBIDDEN`) `storageId` já pertencente a outro usuário ou usado em `announcements`, registra o dono ao vincular e só apaga arquivos próprios ao trocar/remover (`removePhoto`).

8. **Fail-closed para sessão sem linha em `authSessionStates`**
   - `getAuthSession`, `isMfaBlocked` (`convex/oidc/store.ts`) e `account/sessions.list` tratam sessão sem registro em `authSessionStates` como `mfaStatus: "pending"` (bloqueada para fluxos que exigem sessão verificada).

9. **IP confiável no rate limit de `/token`**
   - `extractClientIp` (`convex/oidc/tokenHandler.ts`) usa o último IP não vazio do cabeçalho `X-Forwarded-For` (adicionado pelo proxy confiável), com fallback para `cf-connecting-ip` / `x-real-ip` / `"unknown"`, mantendo o limite por `clientId`.

## Fora

- Validação de DNS em tempo de envio no back-channel logout (proteção contra DNS rebinding): o runtime HTTP do Convex não expõe resolução DNS customizada antes do `fetch`; a validação cobre URLs literais, `localhost` e IPs privados/loopback/link-local/metadata.
- Vínculo pré-`setPhoto` no momento exato do `POST` ao upload URL do Convex Storage: `ctx.storage.generateUploadUrl()` não gera o `storageId` previamente; a posse é gravada no `setPhoto` e protege contra apropriação/exclusão de fotos de outros usuários e imagens de `announcements` sem quebrar o contrato do SDK.
- `npx convex codegen` não foi executado porque não houve alteração de assinaturas públicas de funções que exigissem regenerar `convex/_generated/api.d.ts` (o `.env.local` não está presente neste worktree; `pnpm typecheck` validou todos os workspaces).

## Dúvidas

- Nenhuma pendência bloqueante. Caso no futuro o deploy passe a rodar atrás de múltiplos proxies confiáveis que adicionem mais de um salto ao `X-Forwarded-For`, vale revisar o índice lido em `extractClientIp`.
