# Entrega: Gestão delegada (`managesUsers`) e Admin do tenant

## Feito
- **Motor de escopo (`convex/delegatedScope.ts`):** resolve se o usuário tem gestão total (`full`: super admin, admin do tenant ou `managesUsers` sem dimensões como `Root`) ou restrita (`scoped`: `managesUsers` com dimensões, como `Administrador da empresa`), bloqueia promoção para perfis mais amplos (ex.: `Root`) ou outras empresas, e preserva grants fora do escopo ao atualizar acessos (`mergeScopedGrants`).
- **Admin do tenant (`convex/tenants.ts`, `convex/admin/users.ts`, `convex/mcp.ts`, `apps/web/src/pages/admin/UsersSection.tsx`):** adicionadas mutation `admin.users.setTenantRole`, tool MCP `users_set_tenant_role` e botão no painel lateral de usuários para promover ou rebaixar membros a Admin do tenant.
- **Gestão delegada no painel (`convex/delegatedUsers.ts`, `convex/admin/delegated.ts`, `apps/web/src/pages/admin/DelegatedUsersView.tsx`, `AdminLayout.tsx`, `UserAppAccessCard.tsx`):** gestores com `managesUsers` sem papel de admin do tenant acessam `/admin/users` vendo apenas usuários, convites, perfis e entidades dentro do seu escopo.
- **API HTTP autenticada pelo usuário + SDK (`convex/delegatedHttp.ts`, `convex/oidc/httpHandlers.ts`, `packages/sdk-react/src/userManagement.ts`):** endpoints `/t/<slug>/api/user-management/*` (com CORS estrito) e `createUserManagementClient` no `@gatekey/sdk-react`.

## Fora
- Criação/edição de entidades (ex.: áreas) por gestores delegados e suspensão global no app continuam restritas a admin do tenant / perfil sem dimensão.
- Alteração de dados nos bancos de dev/produção (ex.: marcar `managesUsers: true` no perfil `admin` do InTable) — depende de decisão sua antes de aplicar.

## Dúvidas
- Nenhuma pendência de desenho; falta apenas confirmar se já quer habilitar `managesUsers: true` no perfil `Administrador da empresa` do InTable.
