# Migrar um app para o GateKey

Roteiro para trocar o login próprio de um app (hoje `@convex-dev/auth` com senha) pelo GateKey.
Saiu das migrações do MY·SHORT e do Tucano (dez/2026). O passo a passo de código está no
[guia de integração](sdk.md); aqui fica a ordem, o que muda para quem usa e as armadilhas.

## Resultado esperado

- Só o GateKey entra. O login e o cadastro antigos saem do backend (não ficam convivendo).
- No primeiro login, a pessoa cai na conta que já tinha no app, com os mesmos dados (ligação pelo
  e-mail).
- Cada função do app exige a permissão do GateKey (ex.: ver em query, gravar em mutation).
- O agente do app (MCP) confere no GateKey, a cada uso, se a pessoa ainda tem acesso.
- Nome e foto vêm do perfil do GateKey; a tela de perfil do app vira um link para "Minha conta".

## 1. Levantamento

1. Quem usa o app em produção: `npx convex data users --prod` e `authAccounts --prod`.
   - Quem já tem conta no GateKey (mesmo e-mail) não precisa migrar senha.
   - Os outros: rode `scripts/migrate-legacy-auth` (leva o hash da senha antiga; a pessoa entra no
     GateKey com a mesma senha).
   - App no Supabase: a senha é bcrypt. Exporte as contas para um arquivo e use `--accounts-file`
     (formato no topo do `run.ts`). O GateKey confere o bcrypt e regrava em argon2id no primeiro
     login certo (`convex/legacyPasswords.ts`).
2. Onde o app identifica o usuário: `grep -rn getAuthUserId convex`. Anote se cada uso está em
   query, mutation ou action.
3. Telas de login, cadastro, sair e perfil (`useAuthActions`, `SignInForm`, `signOut`).
4. Se o app tem MCP (`@convex-dev/mcp`), consentimento e ferramentas.
5. Domínios do app (todos: `.app` e `.com.br`) e a porta local.
6. Como o app publica: na Vercel com `npx convex deploy` no build, um push na `main` publica site e
   backend juntos.

## 2. No GateKey (produção, pelo MCP)

1. `clients_create`: client **público**, `publicId` curto (vira o `aud`), `redirectUris` com
   `/callback` em todos os domínios e `http://127.0.0.1:<porta>/callback` (localhost não é aceito;
   use 127.0.0.1), `postLogoutRedirectUris` com `/`, `webOrigins: ["+"]`.
2. `clients_update`: `signupMode` (`open` com `defaultProfile`, se qualquer um pode se cadastrar;
   `invite` se não), `userPrefsMode: "shared"`.
3. `access_schema_set`: escopos do app (ex.: `app:read`, `app:write`) e perfis com
   `defaultScopes`, para que conceder o perfil já dê as permissões.
4. `users_set_app_access`: dê o perfil a quem já usa o app.
5. Se o app tem MCP: `clients_rotate_server_secret` (padrão `grants:read`). Guarde o segredo no
   Convex do app, em dev e prod: `npx convex env set GATEKEY_SERVER_SECRET ...` (e `--prod`).
   Ele não aparece de novo.
6. Ambientes separados (homologação e produção) usam clients separados (ex.: `app` e `app-hml`).

## 3. No app

Siga o [guia de integração](sdk.md), seções 3 a 12. Para migração, o essencial:

- **`auth.config.ts`**: só o GateKey (sem `extraProviders`).
- **`convex/auth.ts`**: `convexAuth({ providers: [] })`. Ninguém entra nem cria conta pelo login
  antigo; as tabelas do Convex Auth ficam pelos dados que já existem.
- **Tabela `gatekeyAccounts`** (`sub`, `userId`, `linkedAt`, índices `by_sub` e `by_user`) e a
  mutation `account.ensure`, que liga o `sub` à conta antiga com o mesmo e-mail (ou cria uma).
- **Troca do `getAuthUserId`**: uma função do app com a mesma assinatura que lê o token do GateKey,
  exige a permissão (gravar em mutation, ver em query) e devolve a conta ligada. Trocar o import
  em cada arquivo resolve todos os pontos de uma vez.
- **MCP**: `getUserId` resolve a conta pela sessão do GateKey e toda ferramenta confere o acesso no
  GateKey antes de rodar (seção 12 do guia).
- **Tela**: botão "Entrar com GateKey", página `/callback` (atenção à armadilha abaixo), sair pelo
  GateKey, perfil apontando para `https://auth.mmlo.app/conta`.
- **Testes**: identidade do GateKey nos testes (`withIdentity({ issuer, subject, profile, access })`)
  e um GateKey de mentira para a API de gestão (`vi.stubGlobal("fetch", ...)`). Cubra: ligação pelo
  e-mail, conta nova, permissão de ver e de gravar, login antigo recusado, agente cortado ao
  suspender e ao tirar o acesso.

## 4. Testar e publicar

1. `npx convex dev --once` no dev do app e teste no Chrome com o site local apontando para o dev:
   entrar, ver os dados, recarregar (continua logado), perfil, sair.
2. O agente: crie uma chave no dev (`mcp:createApiKeyForUser`) e chame uma ferramenta por HTTP
   com a sua conta (funciona) e com uma conta sem GateKey (recusa).
3. Publique (com ok): GateKey primeiro, se mudou algo nele; depois o app.
4. Confira em produção: entrar com uma conta antiga e ver os dados dela.

## Armadilhas já vistas

- **Retorno do login travado na tela de entrada.** A página `/callback` não pode sair do endereço
  antes do GateKey ler o código: os efeitos das telas rodam antes do `GateKeyProvider` começar.
  Fique em `/callback` até a sessão chegar e só saia se `useGateKey().error` vier preenchido.
- **Cadastro antigo aberto.** Tirar o provedor antigo do `auth.config.ts` não basta: o `signIn` com
  `Password` ainda cria contas. Deixe `providers: []`.
- **E-mail no token.** O e-mail vem em `profile.email` (objeto, chave achatada ou JSON em texto,
  conforme o caminho). Leia os três e compare em minúsculas.
- **Erro de permissão "sumindo" no teste do MCP.** Argumento inválido é recusado antes da
  ferramenta rodar; use argumentos válidos para testar a permissão.
- **`localhost` nas redirect URIs** é recusado: use `127.0.0.1`.
- **Suspensão.** Suspender ou tirar o acesso derruba a pessoa na hora, na tela e no agente.
