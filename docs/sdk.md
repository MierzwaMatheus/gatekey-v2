# GateKey SDK — Guia de Integração (`@gatekey/react` e `@gatekey/convex`)

Este guia mostra o passo a passo para conectar um app novo (React + deployment Convex próprio) ao GateKey usando os pacotes `@gatekey/react` e `@gatekey/convex`.

## Arquitetura ("Conexão Convex própria")

O app continua usando o **próprio deployment Convex** para seus dados e funções. O GateKey atua apenas como provedor de identidade (OIDC / OAuth 2.1):

1. O navegador autentica o usuário no GateKey (`Authorization Code + PKCE S256` com `state` e `nonce`).
2. O `@gatekey/react` valida o `id_token` via JWKS (`RS256`, `iss`, `aud`, `nonce`, `exp`), mantém os tokens em memória e renova a sessão **por evento** (sem polling fixo).
3. O `@gatekey/convex` entrega o `access_token` ao `<ConvexProviderWithAuth>` do app, e o deployment Convex do app valida a assinatura diretamente contra o JWKS do tenant (`/t/<slug>/jwks`).

---

## 1. Cadastre o client no GateKey

No painel admin do GateKey (ou via MCP), crie um client **público** (`SPA`) no seu tenant `<slug>`:

- **Redirect URIs**: `https://meu-app.mmlo.app/callback` (e `http://localhost:5173/callback` para dev).
- **Post-logout Redirect URIs**: `https://meu-app.mmlo.app` (e `http://localhost:5173`).
- **Web Origins (CORS)**: `"+"` (deriva das Redirect URIs) ou as origens exatas.
- Anote o `clientId` gerado (ex.: `gk_...`) e o issuer do tenant: `https://auth.mmlo.app/t/<slug>`.

---

## 2. Instale os pacotes

```bash
pnpm add @gatekey/react @gatekey/convex
```

> Se o app não usa Convex, instale apenas `@gatekey/react`.

---

## 3. Configure o backend Convex do app (`convex/auth.config.ts`)

Use o entrypoint `@gatekey/convex/server` (sem dependência de React) para gerar a entrada `customJwt` (RS256 + JWKS do tenant + `applicationID = clientId`):

```ts
// convex/auth.config.ts
import { createGateKeyAuthConfig } from "@gatekey/convex/server";

export default createGateKeyAuthConfig({
  issuer: process.env.GATEKEY_ISSUER ?? "https://auth.mmlo.app/t/mmlo",
  clientId: process.env.GATEKEY_CLIENT_ID ?? "gk_meu_app",
});
```

Durante migrações de um provedor antigo (decisão #16), passe `extraProviders: [provedorAntigo]` para manter convivência no mesmo `auth.config.ts`.

---

## 4. Proteja queries e mutations com `requireAccess`

No servidor Convex do seu app, use `requireAuth` ou `requireAccess(ctx, { profile, scope, modifier, dimension })`:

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
      scope: "pedidos:ler",
      dimension: { unidade: args.storeId },
    });

    // identity.subject é o ID global do usuário no GateKey
    // access.gv é a versão dos grants neste client
    return { requestedBy: identity.subject, gv: access.gv };
  },
});
```

- Se não houver sessão válida, lança `GateKeyAuthError` com `code: "UNAUTHENTICATED"`.
- Se o usuário não tiver um grant compatível com `profile`, `scope`, `modifier` e `dimension`, lança `GateKeyAuthError` com `code: "FORBIDDEN"`.
- O helper lê tanto claims aninhadas quanto chaves achatadas com ponto (`access.profiles`, `access.scopes`) geradas pelo `customJwt` do Convex.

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

---

## 6. Use os hooks e `<RequireAccess>`

```tsx
import { RequireAccess, useAccess, useGateKey } from "@gatekey/react";

export function Header() {
  const { status, user, login, logout, fetchWithAuth } = useGateKey();
  const { roles, can } = useAccess();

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
        scope="pedidos:escrever"
        dimension={{ unidade: "loja-sp" }}
        fallback={<span>Somente leitura</span>}
      >
        <button
          onClick={() => void fetchWithAuth("https://api.meu-app.mmlo.app/pedidos")}
        >
          Criar pedido
        </button>
      </RequireAccess>

      {can("gerente", { modifier: "pode_estornar", dimension: { unidade: "loja-sp" } }) && (
        <span>Estorno liberado</span>
      )}

      <button onClick={() => void logout()}>Sair</button>
    </div>
  );
}
```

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

---

## Exemplo completo

Veja um exemplo mínimo pronto em [`examples/react-convex/`](../examples/react-convex/).
