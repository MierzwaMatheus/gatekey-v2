# Entrega: Management API de usuários (Rubrica)

Branch `feat/management-api-usuarios`. O app (Rubrica CMS) gerencia os próprios usuários pelo token `client_credentials`, como o painel faz para aquele client. Tudo é escopado ao client do token.

## Feito

- `GET /grants`: cada item ganhou `suspended` (suspensão por client).
- `PUT /grants/users/:userId` (`grants:write`): troca atômica via `internal.grants.setForUserClient`; `[]` remove todo o acesso. Erros: 404 (id inválido, inexistente ou sem conta no tenant), 400 (accessSchema), 409 `exclusive_conflict`, 409 `last_holder` (código `LAST_HOLDER` mapeado para 409 em `response.ts`).
- `POST /users/:userId/suspend` (corpo opcional `{reason}`) e `POST /users/:userId/reactivate` (`grants:write`): usam `internal.suspension.suspend/reactivate`. 404 para quem nunca teve ligação com o client (grant, pedido de acesso ou suspensão). 409 `last_holder`.
- `POST /invites` (`invites:write`) reescrito: e-mail (normalizado) de quem já tem conta no tenant vira grant direto (201 `{status:"granted", userId}`); senão cria o convite do tenant por `tenantInvites.send` (e-mail via Resend) e `setPendingAccess` só para este client (201 `{status:"pending", id, email, profile, expiresAt, emailSent}`). O token nunca sai. O grant é validado antes de enviar o e-mail; se o acesso pendente falhar depois do envio, o convite recém-criado é revogado.
- `GET /invites` (`invites:read`): pendentes, no prazo, com acesso pendente para este client; paginação por cursor.
- `DELETE /invites/:id` (`invites:write`): só com acesso pendente neste client (senão 404). Se mais nenhum app tem acesso pendente, revoga o convite (`revoked`); se outro app tem, só remove o acesso deste client (`access_removed`).
- Auditoria: ator `{type:"client"}` e `details.origin = "management_api"` nas rotas novas e reescritas (grants por usuário, suspensão, convites).
- MCP: `clients_create` e `clients_update` aceitam `managementScopes` (validado por `assertManagementScopes` em `clients.create/update`).
- Docs: `docs/management-api.md` e `docs/mcp.md`.
- Testes por área em `convex/management/`: `usersGrants.test.ts`, `usersSuspension.test.ts`, `invites.test.ts` (reescrito); caso do MCP em `convex/mcp.test.ts`. Helpers novos em `tests/management/setup.ts`.

## Fora

- Tabela e código do `invites` antigo foram mantidos: a tabela, `convex/invites.ts`, `convex/lib/inviteMailer.ts` (mailer no-op), o painel (`admin/invites.ts`), MCP, `access.ts` e crons ainda usam. Nenhuma mudança de schema. Só a Management API deixou de usá-los (removidos `inviteOut` do router e `getInvite` do `store.ts`).
- Rotas já existentes (`POST /grants`, `DELETE /grants/:id`, entidades, notificações) não ganharam `auditOrigin`; só as novas e as reescritas.

## Desvios do contrato e decisões

1. `GET /invites` devolve também `grants` (lista completa do acesso pendente neste client), além de `{id,email,profile,expiresAt}`; `profile` é o primeiro grant. Campo extra, não quebra o contrato.
2. `DELETE /invites/:id` responde `status: "access_removed"` quando só tira o acesso deste client (e `"revoked"` quando revoga o convite).
3. E-mail com convite aberto no tenant (criado pelo painel para outro app): o acesso deste client é somado ao convite existente e não há novo e-mail (`emailSent:false`), em vez de 409 do `send`. Se já há acesso pendente neste client, 409 `duplicate_invite`.
4. "Existe no tenant" = conta com o e-mail verificado e ligação com o tenant (membro, grant ou pedido), a mesma regra do painel. Conta que existe no GateKey mas não no tenant recebe convite normal.
5. `PUT /grants/users/:userId` exige conta no tenant (404 caso contrário); quem acabou de ser convidado e ainda não aceitou não tem conta, então use `POST /invites`.

## Dúvidas

- Idempotência e reenvio: não há rota para reenviar o e-mail de um convite pendente pela API. Vale criar?
- `findUserIdByEmail` varre até 5000 usuários (lógica já existente em `superAdmins`); em tenants grandes o `POST /invites` precisará de um índice por e-mail.
- `convex codegen` mexeu apenas em `convex/_generated/api.d.ts`.
