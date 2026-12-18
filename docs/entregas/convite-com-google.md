# Entrar com Google na página do convite

## Feito
- `tenantInvites.getByToken` devolve `googleApps`: nomes dos apps do convite (acessos pendentes) que aceitam Google (chave ligada, app ativo, tenant sem MFA obrigatório).
- `/convite`, sem login: botão "Entrar com Google" quando `googleApps` não está vazio, com o aviso de que o Google vale só nesses apps e precisa ser a conta Google do e-mail convidado. A volta do Google cai na mesma página, já logado, com "Aceitar convite".
- Marca do Google em `apps/web/src/components/GoogleMark.tsx` (compartilhada com o login).

## Fora
- Pontos em endereços do Gmail continuam valendo como e-mails diferentes (decisão do Matheus).
- Entrar no app pelo Google com o e-mail convidado já aceitava o convite sozinho (`acceptOpenTenantInvites`); nada mudou ali.

## Testado
- Vitest (backend e tela), typecheck e lint verdes.
- Navegador (dev): convite com um app com Google e um sem; a página mostra o botão e cita só o app com Google. O login no Google em si não foi feito (pede uma conta Google real).
