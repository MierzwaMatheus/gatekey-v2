# Entrega — Bloqueio progressivo do MFA e limites por IP

## Feito

- **Corte por sessão** (`convex/mfaStore.ts`, `countSessionFailure`): no 5º código errado na
  mesma sessão pendente, a sessão cai (`MFA_SESSION_ENDED`) e a pessoa digita a senha de novo,
  passando pelo limite de senha por conta.
- **Bloqueio da conta** (`convex/lib/mfaLockout.ts`): 10 erros seguidos, somando sessões,
  bloqueiam o desafio por 1 h; cada bloqueio seguinte dobra (2, 4, 8, 16 h) até 24 h. O acerto
  zera erros e escada. Durante o bloqueio nada é conferido nem contado (`MFA_LOCKED` com
  `lockedUntil`). Audit `mfa.locked` com prazo, número do bloqueio e IP.
- **E-mail ao dono** no bloqueio (`emails/templates.ts`, `mfaLockedEmail`): prazo em horário de
  Brasília e botão "Não fui eu, trocar minha senha" para `/reset-password`.
- **Desbloqueio**: recuperar a senha tira o bloqueio (gancho em `revokeAllSessions`, em
  `withSessionTracking`), e o admin do tenant desbloqueia pelo painel (botão "Desbloquear MFA"
  na ficha do usuário, `admin.users.unlockMfa`) e pelo MCP (`users_unlock_mfa`). Audit
  `mfa.unlocked` com `by: password_reset | admin`.
- **O desbloqueio também zera o limite de tentativas por usuário do desafio**
  (`mfa_challenge.user`), para quem trocou a senha ou foi liberado pelo admin entrar na hora.
- **O 10º erro bloqueia sem derrubar a sessão**, para a tela mostrar o prazo; o corte de 5 por
  sessão vale só antes do bloqueio.
- **Tela do MFA**: mostra "Verificação bloqueada até HH:MM…" e trava o formulário até o prazo
  (`mfa.status` devolve `lockedUntil`); quando a sessão cai, volta ao login com o aviso (guardado em `sessionStorage` por
  `lib/loginNotice.ts`, porque a sessão pode cair antes de o erro chegar à tela).
- **Limites por IP agrupam IPv6 pela rede /64** (`convex/lib/ipKey.ts`, aplicado em
  `enforceRateLimit` para todo limite `*.ip`). IPv4 mapeado em IPv6 volta a IPv4.
- **Token OIDC usa o IP do Convex** (`ctx.meta.getRequestMetadata`) em vez de
  `X-Forwarded-For`/`X-Real-IP`/`CF-Connecting-IP`, que o cliente forja. `extractClientIp`
  saiu.
- Testes: `convex/mfaLockout.test.ts`, `convex/lib/ipKey.test.ts`, novos casos em
  `convex/oidc/endpoints.test.ts` e `apps/web/src/lib/mfaHelpers.test.ts`.

## Decisões

- Os testes antigos de rate limit do MFA erravam 10 vezes na mesma sessão; passaram a espalhar
  as tentativas por sessões, sem mudar o que conferem.
- Troca de senha logado (`changePassword`) não desbloqueia: exige sessão completa, que quem
  está bloqueado não tem. O caminho do dono é a recuperação de senha.
- O botão "Desbloquear MFA" aparece sempre; o retorno diz se havia bloqueio.

## Teste no navegador (dev `precise-ibis-124`, conta de teste)

- 5 erros no mesmo login: a sessão cai e o login abre com o aviso.
- 10 erros seguidos: a tela mostra "Verificação bloqueada até HH:MM…" e o e-mail de aviso
  chega com o prazo certo e o link de troca de senha.
- Recuperar a senha: o bloqueio some e o código certo passa.

## Fora

- "Resetar MFA" (apagar o autenticador da pessoa) pelo admin.
- Desbloqueio na troca de senha logado.

## Dúvidas

- Nenhuma.
