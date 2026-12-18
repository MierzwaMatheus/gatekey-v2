# GateKey SDK — Guia de Integração (`@gatekey/react` e `@gatekey/convex`)

Este guia mostra o passo a passo para conectar um app novo (React + deployment Convex próprio) ao GateKey usando os pacotes `@gatekey/react` e `@gatekey/convex`. Para trocar o login de um app que já existe, veja também o [roteiro de migração](migracao.md).

## Arquitetura ("Conexão Convex própria")

O app continua usando o **próprio deployment Convex** para seus dados e funções. O GateKey atua apenas como provedor de identidade (OIDC / OAuth 2.1):

1. O navegador autentica o usuário no GateKey (`Authorization Code + PKCE S256` com `state` e `nonce`).
2. O `@gatekey/react` valida o `id_token` via JWKS (`RS256`, `iss`, `aud`, `nonce`, `exp`), mantém os tokens em memória e renova a sessão **por evento** (sem polling fixo).
3. O `@gatekey/convex` entrega o `access_token` ao `<ConvexProviderWithAuth>` do app, e o deployment Convex do app valida a assinatura diretamente contra o JWKS do tenant (`/t/<slug>/jwks`).

---

## 1. Cadastre o client no GateKey

No painel admin do GateKey (ou via MCP, `clients_create`), crie um client **público** (`SPA`) no seu tenant `<slug>`:

- **ID público** (`publicId`): curto e legível, ex.: `meuapp`. É o `clientId` e o `aud` do token.
- **Redirect URIs**: `https://meu-app.mmlo.app/callback` em cada domínio do app e
  `http://127.0.0.1:5173/callback` para dev (`localhost` é recusado; use `127.0.0.1`).
- **Post-logout Redirect URIs**: `https://meu-app.mmlo.app/` (e `http://127.0.0.1:5173/`).
- **Web Origins (CORS)**: `"+"` (deriva das Redirect URIs) ou as origens exatas.
- **Cadastro**: `signupMode: "open"` com `defaultProfile` (qualquer um entra e já ganha um perfil) ou
  `"invite"` (só convidados).
- **Permissões** (`access_schema_set`): `permissions` do app (ex.: `meuapp:read`, `meuapp:write`,
  cada uma com `key`, `description` e `requires` opcionais) e perfis com `permissions` (as aceitas;
  vazia = todas) e `defaultPermissions` (as que já vêm marcadas ao dar o perfil).
- Issuer do tenant: `https://auth.mmlo.app/t/<slug>`.
- Homologação e produção usam clients separados (ex.: `meuapp` e `meuapp-hml`).

---

## 2. Instale os pacotes

Os pacotes ainda não estão num registro npm. Gere os arquivos no repositório do GateKey e copie
para uma pasta `vendor/` do app:

```bash
# no gatekey-v2
pnpm --filter @gatekey/convex --filter @gatekey/react build
cd packages/sdk-convex && pnpm pack && cd ../sdk-react && pnpm pack
# no app
mkdir -p vendor && cp <gatekey-v2>/packages/sdk-*/gatekey-*.tgz vendor/
npm install ./vendor/gatekey-convex-0.1.0.tgz ./vendor/gatekey-react-0.1.0.tgz
```

Faça commit da pasta `vendor/`: a Vercel instala de lá. Se o app não usa Convex, instale apenas
`@gatekey/react`.

---

## 3. Configure o backend Convex do app (`convex/auth.config.ts`)

Use o entrypoint `@gatekey/convex/server` (sem dependência de React) para gerar a entrada `customJwt` (RS256 + JWKS do tenant + `applicationID = clientId`):

```ts
// convex/auth.config.ts
import { createGateKeyAuthConfig } from "@gatekey/convex/server";

export default createGateKeyAuthConfig({
  issuer: "https://auth.mmlo.app/t/mmlo",
  clientId: "meuapp",
});
```

Deixe o issuer e o `clientId` fixos no código (ex.: `convex/lib/gatekey.ts`): o `convex codegen`
e o deploy leem o `auth.config.ts` antes das variáveis de ambiente existirem. Em migração, não
mantenha o provedor antigo ao lado (veja o [roteiro](migracao.md)).

---

## 4. Proteja queries e mutations com `requireAccess`

No servidor Convex do seu app, use `requireAuth` ou `requireAccess(ctx, { profile, permission, dimension })`:

```ts
// convex/orders.ts
import { requireAccess } from "@gatekey/convex/server";
import { v } from "convex/values";
import { query } from "./_generated/server";

export const listStoreOrders = query({
  args: { storeId: v.string() },
  handler: async (ctx, args) => {
    const { identity, access } = await requireAccess(ctx, {
      profile: "gerente",
      permission: "pedidos:ler",
      dimension: { unidade: args.storeId },
    });

    // identity.subject é o ID global do usuário no GateKey
    // access.gv é a versão dos grants neste client
    return { requestedBy: identity.subject, gv: access.gv };
  },
});
```

- Se não houver sessão válida, lança `GateKeyAuthError` com `code: "UNAUTHENTICATED"`.
- Se o usuário não tiver um grant compatível com `profile`, `permission` e `dimension` (todos no mesmo grant), lança `GateKeyAuthError` com `code: "FORBIDDEN"`.
- O helper lê tanto claims aninhadas quanto chaves achatadas com ponto (`access.profiles`, `access.permissions`) geradas pelo `customJwt` do Convex.

Para o dados do app, você ainda precisa saber **qual conta do app** é a pessoa: veja a seção 10.
Um padrão simples para apps de uma permissão de ver e uma de gravar: uma função
`getAuthUserId(ctx)` do próprio app que exige `app:write` quando `ctx.db` tem `insert`
(mutation) e `app:read` nos outros casos, e devolve a conta ligada.

---

## 5. Conecte o frontend React (`GateKeyProvider` + `ConvexProviderWithAuth`)

```tsx
// src/main.tsx
import { useConvexAuthFromGateKey } from "@gatekey/convex";
import { GateKeyProvider } from "@gatekey/react";
import { ConvexProviderWithAuth, ConvexReactClient } from "convex/react";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";

const convex = new ConvexReactClient(import.meta.env.VITE_CONVEX_URL);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <GateKeyProvider
      issuer="https://auth.mmlo.app/t/mmlo"
      clientId="gk_meu_app"
      redirectUri={`${window.location.origin}/callback`}
      postLogoutRedirectUri={window.location.origin}
      scopes={["openid", "profile", "email", "offline_access"]}
    >
      <ConvexProviderWithAuth client={convex} useAuth={useConvexAuthFromGateKey}>
        <App />
      </ConvexProviderWithAuth>
    </GateKeyProvider>
  </StrictMode>,
);
```

O `<GateKeyProvider>` detecta automaticamente o retorno no `redirectUri` (`?code=...&state=...`), valida `state`, troca o código usando o `code_verifier` PKCE, verifica o `id_token` via JWKS e limpa os parâmetros da URL via `history.replaceState`.

Para a sessão sobreviver ao F5, passe `refreshStorage={createSessionStorageRefreshStore("meuapp:rt")}`
(seção 8). A página `/callback` tem uma armadilha: veja a seção 11.

---

## 6. Use os hooks e `<RequireAccess>`

```tsx
import { RequireAccess, useAccess, useGateKey } from "@gatekey/react";

export function Header() {
  const { status, user, login, logout, fetchWithAuth } = useGateKey();
  const { roles, can, hasPermission } = useAccess();

  if (status === "loading") return <p>Carregando...</p>;
  if (status === "unauthenticated") {
    return <button onClick={() => void login()}>Entrar</button>;
  }

  return (
    <div>
      <span>{user?.name ?? user?.email}</span>
      <span>Perfis: {roles.join(", ")}</span>

      <RequireAccess
        profile="gerente"
        permission="pedidos:escrever"
        dimension={{ unidade: "loja-sp" }}
        fallback={<span>Somente leitura</span>}
      >
        <button
          onClick={() => void fetchWithAuth("https://api.meu-app.mmlo.app/pedidos")}
        >
          Criar pedido
        </button>
      </RequireAccess>

      {can("gerente", { permission: "pode_estornar", dimension: { unidade: "loja-sp" } }) && (
        <span>Estorno liberado</span>
      )}

      {hasPermission("relatorios:ver") && <a href="/relatorios">Relatórios</a>}

      <button onClick={() => void logout()}>Sair</button>
    </div>
  );
}
```

- `hasPermission(p)` olha a união das permissões da pessoa no app (`access.permissions`);
  `can(perfil, { permission, dimension })` e `<RequireAccess permission>` exigem tudo no **mesmo** grant.
- Escopos e modificadores do app viraram uma coisa só, `permissions`: `hasScope`/`hasModifier` e as
  opções `scope`/`modifier` não existem mais. Os escopos OIDC (`scopes={["openid", ...]}`) não mudam.

---

## 7. Refresh por evento (decisão #11)

O SDK **não faz polling fixo** (`setInterval`). A renovação com refresh token rotativo (uso único) acontece apenas sob demanda de eventos:

1. **Antes de expirar**: agenda um único `setTimeout` para `exp - refreshBufferSeconds` (padrão 30 s antes do vencimento).
2. **Ao voltar o foco da aba**: ouve `window.focus` e `document.visibilitychange` (`visible`) para refletir mudanças de grants/bloqueio assim que o usuário retorna à aba.
3. **Ao receber `401`**: `fetchWithAuth()` (ou `notifyUnauthorized()`) força uma renovação e repete a requisição uma vez com o novo `access_token`.
4. **Coalescing (single-flight)**: chamadas simultâneas compartilham a mesma requisição de refresh em andamento, evitando acionar a detecção de reuso do refresh token rotativo.

---

## 8. Armazenamento e proteção dos tokens (por que não usamos `localStorage`)

- **`access_token` e `id_token`**: ficam **exclusivamente em memória**.
- **`refresh_token`**: **nunca é gravado em `localStorage`**.
  - **Padrão (`createMemoryRefreshStore`)**: armazenado em uma closure privada em memória dentro do `GateKeyClient` (não aparece em `localStorage`, `sessionStorage`, `window` nem no estado exposto por `useGateKey()`). Se a aba for recarregada, o próximo login aproveita o cookie SSO `gk_sso` (`HttpOnly; Secure; SameSite=Lax`) no GateKey sem pedir senha novamente.
  - **Alternativa opt-in (`createSessionStorageRefreshStore`)**: para apps que desejam sobreviver a `F5` sem redirecionar ao SSO, o SDK exporta `createSessionStorageRefreshStore()`, que restringe o token à aba atual (`sessionStorage`, descartado ao fechar a aba) e ainda assim nunca usa `localStorage`.
- **Transação PKCE (`code_verifier`, `state`, `nonce`)**: armazenada temporariamente em `sessionStorage` apenas durante o redirecionamento para `/authorize` e removida imediatamente no callback.

### Entrada silenciosa ao abrir o app (`silentSignIn`)

Sem refresh token na aba (aba nova, navegador reaberto, link aberto de fora), o SDK confere a
sessão do GateKey sozinho, com `prompt=none`, antes de mostrar a tela de entrada. Com a sessão
viva, a pessoa entra direto; sem ela (`login_required`), o app mostra a tela de entrada, sem
mensagem de erro. Uma negação de acesso (suspenso, sem acesso) continua chegando como erro.

- Padrão: ligado. Uma tentativa por aba a cada 60 s, para não entrar em laço.
- Páginas públicas do app (ex.: o redirecionador de link curto) não devem passar pelo GateKey:
  passe uma função que diz em quais URLs tentar.

```tsx
<GateKeyProvider
  {...config}
  silentSignIn={(url) => url.pathname === "/" || url.pathname.startsWith("/painel")}
>
```

`silentSignIn={false}` desliga e volta ao comportamento antigo (tela de entrada com botão).

---

## 9. Preferências, novidades e notificações (`UserMenu`, `NotificationBell`, `WhatsNew`)

Portado do `packages/user-prefs` (decisão #22). Além da conexão Convex própria do app, o SDK abre
**uma conexão Convex só para o GateKey** (`GateKeyRealtimeProvider`), por onde chegam em tempo
real as preferências do usuário, as notificações e as novidades.

```tsx
import {
  GateKeyProvider,
  GateKeyRealtimeProvider,
  NotificationBell,
  UserMenu,
  WhatsNew,
} from "@gatekey/react";

<GateKeyProvider issuer="https://auth.mmlo.app/t/mmlo" clientId="gk_meu_app" redirectUri={...}>
  {/* URL do deployment Convex do GateKey (https://<deployment>.convex.cloud) */}
  <GateKeyRealtimeProvider url={import.meta.env.VITE_GATEKEY_CONVEX_URL}>
    <header>
      <NotificationBell onNavigate={(link) => navigate(link)} />
      <UserMenu />
    </header>
    <WhatsNew />
    <App />
  </GateKeyRealtimeProvider>
</GateKeyProvider>;
```

- **`UserMenu`**: avatar (foto ou iniciais), nome e e-mail; edita nome, foto, tema e cor de
  destaque conforme o `userPrefsMode` do client; botão Sair.
- **`NotificationBell`**: sino com contador de não lidas; abrir mostra a lista; clicar marca como
  lida e abre o link (`onNavigate`); "Marcar todas como lidas".
- **`WhatsNew`**: abre sozinho quando há novidade vigente e não vista; carrossel com imagens e
  "Saiba mais"; cada uma é marcada como vista ao avançar.
- `applyPrefs` (padrão `true`) aplica o tema em `<html data-gk-theme="light|dark|system">` e a cor
  em `--gk-accent`. Os componentes usam classes `gk-*` e as variáveis `--gk-accent`,
  `--gk-surface` e `--gk-fg` para o app estilizar.
- Hooks para UI própria: `useUserPrefs()`, `useNotifications()`, `useAnnouncements()` e, em
  baixo nível, `useGateKeyQuery(nome)` / `useGateKeyMutation(nome)`.
- **`useAnnouncementHistory()`** (0.3.1+): histórico de novidades do usuário no app, para uma tela
  "Novidades". Traz lidas e não lidas (`isRead`), **inclusive as vencidas**: o prazo só tira a
  novidade do `WhatsNew`; apagar a novidade tira do histórico. Mais novas primeiro, no máximo 50.
  `markRead(id)` marca como vista.

### `userPrefsMode` do client

| Modo | Lê | Grava |
|---|---|---|
| `shared` (padrão) | preferências globais (as mesmas da tela `/conta` e dos outros apps `shared`) | no global |
| `own` | as do client; o que faltar cai no global | só no client |
| `off` | só nome e foto globais (identidade); sem tema/cor | recusa (`PREFS_DISABLED`); o `UserMenu` esconde os controles |

Nome e foto também vão no token: `profile.name`/`profile.picture` (e `name`/`picture` do id_token e
do `/userinfo`) seguem a mesma regra, com fallback para `metadata.name`/`metadata.picture`.

### Público de notificações e novidades

Sempre dentro do client: só quem tem grant nele. `audience` = `{ kind: "all" }`,
`{ kind: "users", userIds }` ou `{ kind: "grants", profiles, permissions }` (qualquer perfil **ou**
permissão). O público é resolvido na leitura: quem ganha o grant depois também vê; quem perde o
acesso deixa de ver na hora (as queries são reativas aos grants). Publicação: painel
(`/admin/novidades`), MCP (`announcements_*`, `notifications_*`) e, para notificações, a
Management API (`POST /notifications`).

### Autenticação das funções do SDK (decisão técnica)

As funções `sdk/prefs:*`, `sdk/notifications:*` e `sdk/announcements:*` recebem o **access token
do GateKey emitido para o app** como argumento `token` (padrão "token por args" do
`packages/user-prefs`). O GateKey confere o token no próprio chaveiro: `typ: at+jwt`, assinatura
pelo `kid` (chave ativa ou em sobreposição), `iss` = issuer do tenant do client, `aud` = client do
tenant (ativo), `exp`, usuário existente, não bloqueado e com ao menos um grant no client. O client
sai sempre do token, nunca dos argumentos. Token de `client_credentials` e id_token são recusados.

Por que **não** pelo `convex/auth.config.ts` (o painel continua só com o Convex Auth):

1. Os tenants e clients são criados em tempo de execução; o `auth.config.ts` é estático e exigiria
   redeploy a cada tenant (um `issuer` por entrada) e a cada client (um `applicationID` por entrada).
2. Sem `applicationID`, o Convex não confere o `aud`, e a identidade (`ctx.auth`) não expõe o `aud`:
   não haveria como saber de qual client veio o token (isolamento por client).
3. O access token usa `typ: at+jwt` (RFC 9068) e o guia de depuração do Convex pede `typ: JWT` no header (não testado contra um deployment real).

Também não por HTTP actions com Bearer: perderiam o tempo real (o sino e o WhatsNew são
assinaturas de query). Com o token nos argumentos, a assinatura troca de token sozinha quando o SDK
renova (o último valor fica na tela até o novo chegar).

Limite conhecido: o Convex guarda em cache o resultado de uma query enquanto nada que ela leu muda;
uma assinatura aberta com um token que acabou de vencer pode continuar recebendo o mesmo valor em
cache até o próximo refresh do SDK (que acontece antes do `exp`). Mutations sempre conferem o
`exp` na hora.

---

## 10. Conta do app ligada ao GateKey

O `sub` do token é o ID global da pessoa no GateKey. O app guarda a ligação numa tabela própria e
liga no primeiro login, pelo e-mail verificado:

```ts
// convex/schema.ts
gatekeyAccounts: defineTable({ sub: v.string(), userId: v.id("users"), linkedAt: v.number() })
  .index("by_sub", ["sub"])
  .index("by_user", ["userId"]),

// convex/account.ts: a tela chama logo depois do login
export const ensure = mutation({
  args: {},
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity || !isGateKey(identity)) throw new ConvexError("Usuário não autenticado");
    const linked = await ctx.db
      .query("gatekeyAccounts")
      .withIndex("by_sub", (q) => q.eq("sub", identity.subject))
      .unique();
    if (linked) return linked.userId;
    const email = emailOf(identity); // profile.email, em minúsculas
    const existing = await ctx.db.query("users").withIndex("email", (q) => q.eq("email", email)).first();
    const userId = existing?._id ?? (await ctx.db.insert("users", { email }));
    await ctx.db.insert("gatekeyAccounts", { sub: identity.subject, userId, linkedAt: Date.now() });
    return userId;
  },
});
```

- O e-mail pode vir em `profile.email` como objeto, como chave achatada (`"profile.email"`) ou
  como JSON em texto. Leia os três.
- `isGateKey(identity)`: `identity.issuer` igual ao issuer do tenant.
- Na tela, um componente acima das rotas chama `ensure` quando `useConvexAuth().isAuthenticated`
  vira `true` e só mostra o app depois que ela termina.
- **Perfil**: nome e foto vêm de `profile.name` e `profile.picture` do token. Mostre-os e aponte
  "Editar" para `https://auth.mmlo.app/conta`, em vez de manter uma tela de perfil própria. Se o
  servidor do app (Telegram, agente) precisa do nome, copie-o na `ensure`.

## 11. Entrar, voltar e sair

- **Entrar**: `useGateKey().login()`. Guarde antes o caminho atual (ex.: em `sessionStorage`)
  para voltar a ele depois.
- **Voltar (`/callback`)**: a página **não pode sair do endereço antes do GateKey ler o código**.
  Os efeitos das telas rodam antes do `GateKeyProvider` começar; um `<Navigate>` imediato apaga o
  `?code=` e o login trava na tela de entrada. Fique em `/callback` mostrando "Entrando..." até
  `useConvexAuth().isAuthenticated`, e só mande de volta à entrada se `useGateKey().error` vier:

```tsx
export function CallbackPage() {
  const gk = useGateKey();
  const { isAuthenticated } = useConvexAuth();
  const [to] = useState(takeReturnPath);
  if (isAuthenticated) return <Navigate to={to} replace />;
  if (!gk.error) return <p>Entrando...</p>;
  return <Navigate to="/" replace />;
}
```

- **Quando o login falha**: `useGateKey().error` é um `GateKeyError` com `message` já em pt-BR e
  amigável (ex.: "Seu acesso ao MY·SHORT está suspenso. Fale com quem administra o app.") e `code`
  com o código técnico (`access_denied`, `login_required`, `state_mismatch`, `network_error`...).
  Mostre a `message` à pessoa e o `code` num detalhe discreto, para o suporte. Se quiser o nome do
  app na frase de "sem acesso" ou tratar qualquer erro (inclusive de rede), use
  `describeGateKeyError(error, { appName })`, que devolve `{ message, code }` e nunca vaza texto
  técnico. Suspenso, sem convite e app desativado chegam como `access_denied` com a frase certa;
  `login_required` vira "Sua sessão expirou. Entre de novo.".

```tsx
import { describeGateKeyError, useGateKey } from "@gatekey/react";

const { error } = useGateKey();
if (error) {
  const { message, code } = describeGateKeyError(error, { appName: "MY·SHORT" });
  return (
    <p role="alert">
      {message} <small>código: {code}</small>
    </p>
  );
}
```

  Na tela do GateKey, quem está suspenso ou sem acesso vê a mesma frase com o botão "Voltar ao
  aplicativo", que leva ao `/callback` com `?error=access_denied`.

- **Sair**: `useGateKey().logout()` (encerra a sessão no GateKey e volta ao
  `postLogoutRedirectUri`).

## 12. Servidor e agente do app (credencial de servidor)

O agente do app (MCP) e outros processos do servidor não recebem o token do GateKey da pessoa.
Para conferir o acesso dela a cada uso, o app público ganha uma **credencial de servidor**: um
segredo que só o backend usa para pedir um token `client_credentials` e ler os grants na
[Management API](management-api.md).

1. Gere pelo MCP (`clients_rotate_server_secret`, padrão `grants:read`) ou na tela de Clients
   ("Credencial de servidor"). O segredo aparece uma vez.
2. Guarde no Convex do app: `npx convex env set GATEKEY_SERVER_SECRET ...` (dev e `--prod`).
3. No servidor:

```ts
// token do app (guarde em memória até perto do vencimento)
const res = await fetch(`${ISSUER}/token`, {
  method: "POST",
  headers: { "Content-Type": "application/x-www-form-urlencoded" },
  body: new URLSearchParams({
    grant_type: "client_credentials",
    client_id: "meuapp",
    client_secret: process.env.GATEKEY_SERVER_SECRET!,
    scope: "grants:read",
  }).toString(),
});
// acesso atual da pessoa (sub = ID dela no GateKey)
const grants = await fetch(`${ISSUER}/api/v1/grants?userId=${sub}`, {
  headers: { Authorization: `Bearer ${token}` },
});
// data[0] ausente = sem acesso; data[0].suspended = suspenso; grants[].permissions = permissões
```

4. No MCP (`@convex-dev/mcp`): envolva o `createTool` para que toda ferramenta confira o acesso
   antes de rodar (escopo de gravação nas ferramentas de escrita), e resolva o `getUserId` pela
   sessão do GateKey (`gatekeyAccounts`). Conta sem ligação ao GateKey não usa o agente.

Tirar a credencial (`clients_remove_server_secret`) corta o acesso do servidor na hora.

---

## 13. Corte imediato (back-channel logout)

Suspender uma pessoa, ou tirar o acesso dela ao app, revoga os refresh tokens e sobe o `gv`, mas
o **access token que ela já tem continua assinado e válido até vencer** (5 min por padrão): o
Convex do app só confere a assinatura. Para a requisição dela falhar na hora, o GateKey avisa o
app (OIDC Back-Channel Logout 1.0, adaptado) e o app recusa tokens com `gv` menor que o do aviso.

### Como funciona

1. A pessoa perde o acesso ao app: **suspensão**, remoção do **último** grant (`grants_revoke`,
   `users_set_app_access` com lista vazia, painel) ou **bloqueio geral** da conta. O refresh
   também é cortado.
   Mudar de perfil e **continuar com acesso** (conceder outro grant, revogar um de vários,
   `users_set_app_access` trocando a lista) só avisa nos clients com a opção
   `backchannelOnGrantChange` ligada (veja "Troca de perfil sem logout" abaixo); fora isso, o
   token velho segue valendo até vencer.
2. O GateKey sobe o `gv` dela no app e faz `POST` (`application/x-www-form-urlencoded`) com o
   campo `logout_token` para o `backchannelLogoutUri` do client.
3. O app grava `{ sub, gv, revokedAt }`. A partir daí, todo access token da pessoa com `gv`
   **menor** que o gravado é recusado. Depois de reativada, os tokens novos já nascem com `gv`
   maior e passam.

### `logout_token` (JWT RS256, mesmo chaveiro/JWKS dos tokens do tenant)

| Onde | Campo | Valor |
|---|---|---|
| header | `alg`, `kid`, `typ` | `RS256`, id da chave no JWKS, `logout+jwt` |
| claim | `iss` | issuer do tenant (`https://auth.mmlo.app/t/<slug>`) |
| claim | `aud` | `clientId` do app (o ID público, ex.: `tucano`) |
| claim | `sub` | id da pessoa no GateKey (igual ao `identity.subject` no Convex) |
| claim | `iat`, `exp` | emissão e validade de **2 min** |
| claim | `jti` | id único (cada tentativa de entrega tem um novo) |
| claim | `events` | `{ "http://schemas.openid.net/event/backchannel-logout": {} }` |
| claim | `gv` | nova versão do acesso da pessoa **neste app** |

Não tem `nonce` nem `sid` (o discovery publica `backchannel_logout_supported: true` e
`backchannel_logout_session_supported: false`). O app responde **2xx**; qualquer outra resposta
(ou falha de rede) é tentada de novo, até 3 vezes (imediato, +30 s, +5 min), e cada tentativa
aparece no audit log (`backchannel.sent` / `backchannel.failed`, sem token nem query da URL).

### Qual campo ler no token

O `gv` chega na identity do Convex como claim de nível superior: `identity.gv` (número). Use
`getAccessFromIdentity(identity).gv` (devolve `null` se faltar). Não dependa do `iat` na
identity: o Convex não o garante.

### O que o app precisa ter

**1. Tabela de revogações** (`convex/schema.ts`):

```ts
gatekeyRevocations: defineTable({
  sub: v.string(), // id da pessoa no GateKey
  gv: v.number(), // maior gv já avisado
  revokedAt: v.number(), // ms
}).index("by_sub", ["sub"]),
```

**2. Gravar o aviso e conferir** (`convex/gatekeyRevocations.ts`):

```ts
import {
  GateKeyAuthError,
  getAccessFromIdentity,
  isTokenRevoked,
  requireAuth,
} from "@gatekey/convex/server";
import { v } from "convex/values";
import { internalMutation, type MutationCtx, type QueryCtx } from "./_generated/server";

export const record = internalMutation({
  args: { sub: v.string(), gv: v.number() },
  handler: async (ctx, { sub, gv }) => {
    const row = await ctx.db
      .query("gatekeyRevocations")
      .withIndex("by_sub", (q) => q.eq("sub", sub))
      .unique();
    if (!row) await ctx.db.insert("gatekeyRevocations", { sub, gv, revokedAt: Date.now() });
    else if (gv > row.gv) await ctx.db.patch(row._id, { gv, revokedAt: Date.now() });
    // gv menor ou igual: aviso repetido ou fora de ordem, ignora.
  },
});

/** Use no lugar de `requireAuth`/antes do `requireAccess`: falha se o token foi revogado. */
export async function requireNotRevoked(ctx: QueryCtx | MutationCtx) {
  const identity = await requireAuth(ctx);
  const { gv } = getAccessFromIdentity(identity);
  const revocation = await ctx.db
    .query("gatekeyRevocations")
    .withIndex("by_sub", (q) => q.eq("sub", identity.subject))
    .unique();
  if (isTokenRevoked({ tokenGv: gv }, revocation)) {
    throw new GateKeyAuthError("UNAUTHENTICATED", "Acesso revogado.");
  }
  return identity;
}
```

Chame `requireNotRevoked(ctx)` no helper que resolve o usuário do app (o mesmo que hoje chama
`requireAccess`/`requireAuth`), para toda query, mutation e action passar por ela. Como é uma
leitura do banco, as queries que a tela mantém abertas recalculam sozinhas quando o aviso chega:
a tela da pessoa suspensa falha na hora, sem esperar o token vencer.

**3. Rota HTTP que recebe o aviso** (`convex/http.ts`):

```ts
import { GateKeyLogoutTokenError, verifyLogoutToken } from "@gatekey/convex/server";
import { httpRouter } from "convex/server";
import { internal } from "./_generated/api";
import { httpAction } from "./_generated/server";

const http = httpRouter();

http.route({
  path: "/gatekey/logout",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const token = (await request.formData()).get("logout_token");
    if (typeof token !== "string") return new Response("logout_token ausente", { status: 400 });
    try {
      const { sub, gv } = await verifyLogoutToken({
        token,
        issuer: "https://auth.mmlo.app/t/mmlo", // o mesmo do auth.config.ts
        clientId: "meuapp", // o mesmo do auth.config.ts
      });
      await ctx.runMutation(internal.gatekeyRevocations.record, { sub, gv });
    } catch (err) {
      if (err instanceof GateKeyLogoutTokenError) return new Response("invalid", { status: 400 });
      throw err; // falha nossa: o GateKey tenta de novo
    }
    return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
  }),
});

export default http;
```

`verifyLogoutToken({ token, issuer, clientId, jwksUrl? })` confere assinatura pelo JWKS do tenant
(guardado em cache), `iss`, `aud`, `exp`, `typ: logout+jwt`, o evento de logout e a ausência de
`nonce`, e devolve `{ sub, gv, iat, jti }`. Lança `GateKeyLogoutTokenError` se algo falhar.

**4. Cadastrar a URL no GateKey**: `https://<deployment>.convex.site/gatekey/logout` em
**Admin > Clients > URL de back-channel logout**, ou `clients_update` com
`backchannelLogoutUri` (tool MCP; `null` remove). Só https (http em `127.0.0.1`/`localhost`).

### Na tela: `GateKeyAccessBoundary`

Com o acesso cortado, as queries do app passam a ser recusadas. Sem tratamento, a tela quebra.
Envolva o app com `GateKeyAccessBoundary` (de `@gatekey/convex/react`), dentro do
`ConvexProviderWithAuth`: ao ver a recusa, ele força a renovação; no corte total ela falha e o app volta à tela
de entrada com a mensagem do GateKey; na troca de perfil ela dá certo, o Convex passa a usar o
token novo e a tela segue. Outros erros passam adiante.

```tsx
<ConvexProviderWithAuth client={convex} useAuth={useConvexAuthFromGateKey}>
  <GateKeyAccessBoundary>
    <App />
  </GateKeyAccessBoundary>
</ConvexProviderWithAuth>
```

### Troca de perfil sem logout (`backchannelOnGrantChange`)

Quando os grants da pessoa num app mudam e ela **continua com acesso** (ex.: perfil `admin` vira
`blog-editor`), o app só saberia no próximo refresh (até 5 min). Com a opção
`backchannelOnGrantChange` ligada no client (**Admin > Clients > Avisar também quando o perfil ou
os acessos mudam**, ou `clients_update` com `backchannelOnGrantChange: true`), o GateKey manda o
**mesmo** `logout_token`, com o `gv` novo, a cada mudança. Uma chamada de `users_set_app_access`
(ou do painel) manda um único aviso, mesmo trocando vários grants; quem ainda não tinha nenhum
grant não recebe (não há token para renovar).

Por que isso não desloga: o app só grava o `gv` (a tabela `gatekeyRevocations` acima) e
`isTokenRevoked` recusa só `tokenGv < revocation.gv`. O token antigo cai fora; o refresh token
**não** é revogado (só o corte total faz isso), então o SDK renova e recebe um token com o `gv`
novo (igual ao do aviso, que passa) e o perfil novo. Não há claim nova: o `logout_token` é igual
ao de corte; o que separa os dois casos é o refresh, que no corte falha e na troca funciona.

No navegador, `GateKeyAccessBoundary` (versão do `@gatekey/convex` com este recurso) faz: query
recusada (`Acesso revogado`) → renova à força → **o `fetchAccessToken` do hook muda de
identidade**, e o `ConvexProviderWithAuth` autentica de novo com o token novo → a tela volta. Sem
essa troca de identidade o Convex continuaria mandando o token velho até ele vencer e a tela
ficaria em erro; por isso a opção nasce **desligada**: apps com `@gatekey/convex` 0.2.0
(Códice, Tucano, MY·SHORT, Antares) funcionam sem mudança, mas só devem ligá-la depois de
atualizar o SDK. Com a opção desligada, nada muda para eles.

### Detalhes que valem saber

- A chave é o `gv`, não a hora: aviso repetido ou fora de ordem não faz mal (guarde o maior).
- `isTokenRevoked({ tokenGv, tokenIat }, revocation)` devolve `true` quando `tokenGv <
  revocation.gv`. Token sem `gv` cai no `tokenIat` (em segundos) contra `revokedAt`; sem os dois,
  é recusado.
- As linhas de `gatekeyRevocations` podem ser apagadas depois do TTL do access token (5 min por
  padrão) mais uma folga: tokens mais antigos que isso já venceram.
- Se o aviso se perder (as 3 tentativas falharam), o token velho vale até vencer, e (no corte
  total) o refresh continua cortado; na troca de perfil, o app só vê o perfil novo no próximo
  refresh. O audit log mostra `backchannel.failed` com `final: true`.

---

## Exemplo completo

Veja um exemplo mínimo pronto em [`examples/react-convex/`](../examples/react-convex/).
