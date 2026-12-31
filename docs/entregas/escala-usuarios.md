# Busca de usuários e listas do gestor em qualquer tamanho

## Feito

- **Usuário pelo e-mail** (`findUserIdByEmail`): por índice, sem o teto de 5.000 contas. O componente
  `authEmail` só oferece `lookupEmail`, que é mutation, exige IP de cliente e tem limite por IP; não
  serve em query nem pela CLI. Por isso existe `verifiedEmailOwners`, atualizada na mesma transação do
  cadastro confirmado, de todo login, da troca de e-mail e da exclusão da conta. O Google já tinha
  índice próprio (`googleIdentities`). A linha do índice é só uma pista: vale se o e-mail ainda está
  entre os verificados da conta, então linha velha não associa ninguém ao e-mail de outro.
- **Listas do gestor** (`convex/delegatedListing.ts`): `grantEntities` e `pendingAccessEntities` guardam
  uma linha por entidade de cada grant e convite. A busca percorre as entidades do gestor e as filhas e
  lê só quem tem acesso nelas. `grantCoveredByManager` continua decidindo o que aparece, sobre os grants
  reais. Só `lib/accessStore.ts` grava em `grants` e `pendingAppAccess` (há um teste que cobra isso).
- **Páginas**: `GET /users` e `/invites` da gestão delegada aceitam `limit` (até 200) e `cursor` e
  devolvem `nextCursor`. Sem parâmetros, a resposta continua sendo a lista inteira. SDK:
  `listUsersPage` e `listInvitesPage`. O painel carrega todas as páginas.
- **Convite aberto pelo e-mail**: por índice, sem o teto de 1.000 convites do tenant (antes, passando
  disso, dava para convidar a mesma pessoa duas vezes).
- **Nome da entidade no convite**: `{dimension.<chave>.name}` em `invite.sender` e `invite.purpose`.

## Publicar

1. Publicar o Convex (cria tabelas e índices; as buscas seguem pela leitura antiga).
2. `npx convex run lookupBackfill:run` naquele deployment. Se cair no meio, rodar de novo continua.
3. `npx convex run lookupBackfill:status`: os três índices com `completedAt`.
4. Publicar o web (depende das funções novas do passo 1) e, quando for usar as páginas, o SDK.
5. Só então gravar marcador em `invite` de algum perfil.

Se o Convex voltar para uma versão anterior e depois avançar, ou se alguém gravar direto nas tabelas
(`convex import`, dashboard), rode `lookupBackfill:run '{"restart": true}'`.

## Limites que ficam

- A lista inteira numa consulta só (`admin.delegated.listUsers`, mantida para telas antigas abertas)
  passa do limite de leituras do Convex perto de 1.000 pessoas e dá erro, como antes. As páginas não.
- Gestor com mais de 1.000 entidades abaixo dele, e quem gerencia o app todo: lê o app inteiro, em
  páginas. Completo, porém mais lento.
- Entidades: uma consulta só, até 32.000 por tenant; acima disso dá erro em vez de cortar.

## Fora

- Outras leituras com teto: `tenantUsers.ts` (usuários do tenant, 5.000), `bulkAccess.ts` (acesso em
  lote, 5.000), `pendingTenantInvites` (1.000; tela de convites e `GET /invites` da Management API).
- `entities.remove` não olha acessos guardados em convites do tenant (já era assim).
- `convex/_generated/api.d.ts` foi atualizado à mão, sem `codegen`, para não falar com deployment.
