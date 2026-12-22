<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="packages/ui/brand/svg/gatekey-wordmark-color.svg" />
  <img src="packages/ui/brand/svg/gatekey-wordmark-black.svg" alt="GateKey" width="420" />
</picture>

<br />
<br />

### _Uma porta só para todos os seus apps._

Servidor de login e de acesso, multi-empresa, feito em Convex. Seus apps entram pelo GateKey,
recebem um token que já diz **o que cada pessoa pode fazer** e deixam de cuidar de senha,
cadastro, passkey e permissão.

[English](./README.md) · **Português**

<br />

[![Licença](https://img.shields.io/badge/licen%C3%A7a-AGPL--3.0-B670F8?style=flat-square)](./LICENSE)
[![Stack](https://img.shields.io/badge/Convex%20%2B%20React-141414?style=flat-square)](https://convex.dev)
[![Protocolo](https://img.shields.io/badge/OIDC%20%2F%20OAuth%202.1-BEF264?style=flat-square&labelColor=141414)](./docs/oidc.md)
[![MCP](https://img.shields.io/badge/MCP-pronto-B670F8?style=flat-square)](./docs/mcp.md)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-141414?style=flat-square)](https://www.typescriptlang.org)

</div>

<br />

## O que é o GateKey

Todo app novo começa pelo mesmo trabalho repetido: tela de login, cadastro, esqueci a senha,
confirmação de e-mail, quem é admin, quem só pode ver. Cada app faz do seu jeito, e a pessoa
acaba com uma senha diferente em cada um.

O GateKey tira isso dos apps. Ele é o provedor de identidade (OIDC / OAuth 2.1) e também o lugar
onde você decide **quem acessa o quê**: perfis, permissões e até "gerente só da loja X". O app
recebe um token assinado com tudo isso e só precisa conferir.

> Em produção em [auth.mmlo.app](https://auth.mmlo.app), com o [MY·SHORT](https://short.mmlo.app)
> e o [Tucano](https://tucano.mmlo.app) já migrados.

<br />

## O que vem pronto

|     | Recurso                              | O que entrega                                                                                                       |
| --- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------- |
| 🔐  | **Login completo**                   | Senha, passkey, MFA por app autenticador, confirmação de e-mail e troca de senha por link, com e-mails em português |
| 🏢  | **Multi-empresa**                    | Cada tenant tem o próprio endereço (`/t/<slug>`), apps, pessoas e marca. Uma conta entra em vários tenants          |
| 📱  | **Login pelo celular**               | Libera o login de um computador com a digital, pelo tempo que você escolher; encerra qualquer sessão pelo celular   |
| ⏳  | **Sessão temporária**                | Em computador emprestado, a sessão termina sozinha e não mexe na segurança da conta                                 |
| 🧭  | **SSO entre apps**                   | Entrou num app, os outros abrem sem pedir senha de novo                                                             |
| 🎛️  | **Acesso por app**                   | Cada app declara perfis, permissões, extras e onde o perfil vale. O GateKey recusa o que não cabe                   |
| 🗂️  | **Entidades**                        | Regionais, lojas, equipes em árvore, para dizer "gerente da Loja Curitiba"                                          |
| ⛔  | **Suspensão na hora**                | Suspender ou tirar o acesso derruba a pessoa no app e no agente dele imediatamente                                  |
| ✉️  | **Convites e cadastro**              | Cadastro aberto com perfil padrão, só por convite ou com aprovação                                                  |
| 🙋  | **Painel para todos**                | Admin gerencia tenants, apps e pessoas; qualquer usuário vê os apps em que tem acesso e edita o próprio perfil      |
| 🔔  | **Preferências, avisos e novidades** | Nome, foto, tema e cor valem em todos os apps; sino de notificações e carrossel de novidades prontos no SDK         |
| 🧩  | **API de gestão**                    | O servidor de cada app concede acesso, convida e notifica por HTTP                                                  |
| 🤖  | **MCP**                              | Tudo o que o painel faz, um agente (Claude, ChatGPT) também faz, com a autorização de quem conectou                 |
| 🔑  | **Chaves que giram**                 | Assinatura RS256 com rotação e sobreposição de chaves, JWKS público por tenant                                      |
| 📜  | **Auditoria**                        | Quem fez o quê, por qual caminho (painel, MCP, API), com busca e retenção configurável                              |

<br />

## Como funciona

```mermaid
sequenceDiagram
    participant P as Pessoa
    participant A as Seu app (React + Convex)
    participant G as GateKey
    P->>A: Entrar
    A->>G: /t/mmlo/authorize (PKCE)
    G->>P: Login, passkey ou MFA (ou SSO, se já entrou)
    G->>A: código
    A->>G: /t/mmlo/token
    G-->>A: access token com perfis e permissões
    A->>A: Convex confere a assinatura pelo JWKS do tenant
    A->>P: Abre o app com o que ela pode fazer
```

O app continua com o **próprio Convex** para os dados dele. O GateKey só diz quem é a pessoa e o
que ela pode fazer: o Convex do app valida o token direto no JWKS do tenant, sem chamada extra
por requisição.

<br />

## Entrar com o celular

Num computador que não é seu, você não precisa digitar a senha. Abra `/celular` no celular (dá para
instalar como app) e use a digital:

1. O celular mostra um código de 8 dígitos, que vale 1 minuto e uma única vez.
2. No computador, escolha "Entrar com o celular" e digite o código.
3. O celular mostra qual aparelho está pedindo. Você escolhe por quanto tempo e libera ou recusa.

A **sessão temporária** dura 15 min, 1 h, 4 h ou 8 h e termina sozinha, junto com os apps abertos por
ela. Também dá para escolher na tela de login ("Este computador não é meu"). Enquanto dura, ela não
mexe na segurança da conta, não promove administradores, não cria nem troca chaves de apps e não
conecta agentes novos. Pelo celular, você dá mais tempo a ela ou encerra qualquer sessão.

No Android, `/celular` cadastra uma passkey presa ao aparelho, para o Chrome abrir o leitor de
digital em vez do gerenciador de senhas. Detalhes e limites conhecidos:
[login pelo celular](./docs/entregas/login-celular.md).

<br />

## Integrar um app

```tsx
// src/main.tsx
<GateKeyProvider
  issuer="https://auth.mmlo.app/t/mmlo"
  clientId="meuapp"
  redirectUri={`${window.location.origin}/callback`}
  scopes={["openid", "profile", "email", "offline_access"]}
>
  <ConvexProviderWithAuth client={convex} useAuth={useConvexAuthFromGateKey}>
    <App />
  </ConvexProviderWithAuth>
</GateKeyProvider>
```

```ts
// convex/pedidos.ts
export const listar = query({
  args: { loja: v.string() },
  handler: async (ctx, { loja }) => {
    await requireAccess(ctx, { profile: "gerente", scope: "pedidos:ler", dimension: { loja } });
    // ...
  },
});
```

- [Guia de integração](./docs/sdk.md): do cadastro do app à tela de login, permissões e menu do usuário.
- [Migrar um app que já existe](./docs/migracao.md): roteiro, ordem de publicação e armadilhas.
- [Token](./docs/token.md), [OIDC](./docs/oidc.md), [API de gestão](./docs/management-api.md) e [MCP](./docs/mcp.md).

<br />

## Estrutura

```
convex/            backend: OIDC, acesso, painel, API de gestão, MCP, e-mails, chaves
apps/web/          site: login, consentimento, Minha conta, /celular e painel /admin
packages/sdk-react/    @gatekey/react: login, sessão, hooks, UserMenu, sino, novidades
packages/sdk-convex/   @gatekey/convex: auth.config, requireAccess, ponte com o Convex
packages/ui/       componentes e marca
examples/          app de exemplo (React + Convex)
scripts/           migração de senhas de apps antigos
docs/              guias e decisões
```

<br />

## Rodando localmente

Requisitos: Node 22+, pnpm e uma conta no [Convex](https://convex.dev).

```bash
pnpm install
npx convex dev          # cria/usa o deployment de desenvolvimento
pnpm dev:web            # site em http://localhost:5173
```

Variáveis do Convex usadas em produção: `SITE_URL`, `ISSUER_BASE_URL`, `RP_ID` (passkeys),
as chaves de cifra do chaveiro e as do [Resend](https://resend.com) para e-mail.

```bash
pnpm test        # Vitest + convex-test
pnpm typecheck
pnpm lint
```

O projeto é feito em TDD: teste falhando antes do código, um commit por passo.

<br />

## Licença

- **Servidor, site e painel**: [GNU AGPL-3.0](./LICENSE). Você pode usar, estudar, mudar e
  redistribuir. Se oferecer uma versão modificada como serviço pela rede, precisa disponibilizar o
  código dessa versão para quem usa.
- **SDKs** (`@gatekey/react` e `@gatekey/convex`): MIT. Seu app pode usar o GateKey sem mudar a
  licença dele.

<br />

<div align="center">
<sub>Feito por <a href="https://mmlo.app">mmlo.</a></sub>
</div>
