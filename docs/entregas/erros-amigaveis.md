# Erros amigáveis

## Feito

- **Mapa central no front** (`apps/web/src/lib/friendlyErrors.ts`): `friendlyError(err, { appName, fallback })` devolve `{ message, code, retryAfterSec }`; `describeAccessDenied(reason, appName)` e `describeOidcError(code, appName)` para a tela /erro. Código de backend com frase no mapa usa o mapa; sem frase no mapa usa a mensagem pt-BR do servidor (`NOT_FOUND`, `INVALID_*`...); JSON cru, "Erro: CODIGO" e "Server Error" nunca aparecem.
- **Painel**: `formatError` (toasts/formulários do admin) e `parseConvexError`/`formatMfaError` passam pelo mapa. Login e consentimento deixaram de mostrar `err.message` cru (era o JSON do ConvexError). Cadastro de passkey não mostra mais o código entre parênteses.
- **Fluxo OIDC**: `completeAuthorization` devolve `denied` também para pessoa suspensa (`USER_BLOCKED`, antes lançava erro técnico). O `error_description` na volta ao app agora é pt-BR com o nome do app (`convex/oidc/denial.ts`). Novo `getDeniedAuthRequest` (query) e campo `deniedReason` em `oidcAuthRequests`.
- **Tela /erro** (`ErrorPage`): mostra a frase amigável com o nome do app, botão "Voltar ao aplicativo" (URL de retorno de um redirect_uri já validado, buscada pelo id secreto do pedido, sem open redirect) e "código: X" discreto. A descrição técnica do servidor não aparece. Login e consentimento levam para ela quando o acesso é negado.
- **/authorize**: SSO direto com acesso negado abre a tela /erro (com `prompt=none` continua devolvendo `error=access_denied` ao app, com descrição pt-BR); app desativado abre /erro em vez de JSON; `login_required` e `consent_required` ganharam `error_description` pt-BR.
- **SDK @gatekey/react**: `describeGateKeyError(error, { appName })` exportado; `GateKeyError.message` já é amigável, `code` é o técnico e `detail` guarda o texto original; erros de rede e da troca do code/renovação viram `GateKeyError` (`network_error`, `token_error`, `refresh_failed`). Documentado em `packages/sdk-react/README.md` (novo) e em `docs/sdk.md` seção 11.

## Tabela código -> mensagem (resumo)

| Código | Mensagem |
| --- | --- |
| `SUSPENDED` / `USER_BLOCKED` | Seu acesso ao {app} está suspenso. Fale com quem administra o app. |
| `NOT_INVITED` | Você ainda não tem acesso ao {app}. Peça um convite a quem administra o app. |
| `NO_ACCESS_SCHEMA` | Você ainda não tem acesso ao {app}. Fale com quem administra o app. |
| `REJECTED` | Seu pedido de acesso ao {app} não foi aprovado. Fale com quem administra o app. |
| `REVOKED` | Seu acesso ao {app} foi removido. Fale com quem administra o app. |
| `CLIENT_DISABLED` / `client_invalido` | O {app} está desativado no momento. / Este app está desativado ou não existe. |
| `ACCESS_REFUSED` (recusou o consentimento) | Você não autorizou o acesso do app. Entre de novo se quiser tentar outra vez. |
| `login_required`, `UNAUTHENTICATED`, `NOT_LOGGED_IN`, `refresh_failed` | Sua sessão expirou. Entre de novo. |
| `consent_required` | Falta você autorizar o acesso do app. Entre de novo para continuar. |
| `invalid_request`, `INVALID_AUTH_REQUEST` | Este pedido de login não vale mais / venceu. Volte ao app e entre de novo. |
| `invalid_grant` | Seu login expirou antes de terminar. Tente entrar de novo. |
| `state_mismatch`, `invalid_callback`, `token_error` | Não foi possível confirmar o login. Tente entrar de novo. |
| `network_error` | Sem conexão com o login. Confira sua internet e tente de novo. |
| `redirect_invalido` | O endereço de retorno deste app não está autorizado. Fale com quem administra o app. |
| `INVALID_CHALLENGE`, `CHALLENGE_EXPIRED` | Este link é inválido ou expirou. Peça um novo. |
| `INVITE_EXPIRED` / `INVITE_NOT_PENDING` | Este convite venceu. / já foi usado ou cancelado. |
| `MFA_INVALID_CODE` | Código inválido. Confira o app autenticador ou use um código de recuperação. |
| `RATE_LIMITED` | Muitas tentativas. Tente de novo em {n}s. |
| `FORBIDDEN` | Você não tem permissão para fazer isso. |
| `LAST_SUPER_ADMIN` | O GateKey precisa de pelo menos um super admin. Indique outro antes de remover este. |
| `SLUG_TAKEN` | Já existe um tenant com este endereço (slug). Escolha outro. |
| erro de servidor não tratado | Algo deu errado do nosso lado. Tente de novo em instantes. |

A lista completa está em `friendlyErrors.ts` (front) e `packages/sdk-react/src/errors.ts` (SDK).

## O que os apps precisam trocar (MY·SHORT, Tucano)

1. Atualizar `@gatekey/react` para esta versão.
2. Na página `/callback` (e onde mostram `useGateKey().error`), trocar o texto fixo ("// error: não foi possível entrar") por `describeGateKeyError(error, { appName })`: mostrar `message` e, num detalhe discreto, `code`.
3. Não exibir `error.detail` nem `error_description` da URL: são técnicos.

## Fora

- Audit log, suspensão, backchannel e clients (outros agentes). `completeAuthorization` só ganhou o desvio do bloqueio para `denied`; a lógica de suspensão em si não foi tocada.
- `formatAuthError` (`authErrors.ts`) e `formatPasswordError` já estavam em pt-BR e foram mantidos como estão.
- Erros de `/token`, `/userinfo` e da Management API continuam no formato OAuth/JSON (consumidos por código, não por pessoas).
- Mensagens específicas de validação do backend (`INVALID_*`, `NOT_FOUND`) seguem como o servidor escreveu (já em pt-BR).

## Dúvidas

- O mapa existe em três lugares (front, backend `denial.ts` para o `error_description`, SDK) porque são pacotes separados; manter em sincronia manualmente. Vale um pacote compartilhado?
- Suspensão é outro agente: se ele criar um motivo novo (ex.: `SUSPENDED`), a frase já existe; qualquer outro código cai em "Você não tem acesso ao {app}".
- `npx convex codegen` imprimiu "Uploading functions to Convex" ao rodar neste worktree; confira se isso tocou o deployment do `.env.local`.
