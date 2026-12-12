# Entrega — Página de login personalizada por client (`loginPage`)

## Feito

- **Schema e validação (`convex/`):**
  - Adicionado `loginPageConfig` em `convex/lib/validators.ts`, `convex/schema/clients.ts` e validação dedicada em `convex/lib/loginPage.ts` (URLs seguras `http(s)`/relativas, cores sem injeção e limite de 20 KB por bloco livre).
  - Aceito em `clients.create`, `clients.update` (com `null` para limpar) e `admin.clients.create`/`update`.
  - Retornado junto com `signupMode` em `oidc.authorize.getAuthRequest` e em `oidc.authorize.getDeniedAuthRequest`.
- **MCP (`convex/mcp.ts`, `convex/mcpOps.ts`):**
  - Exposto `loginPage` em `clients_create` e `clients_update` (com `null` para remover).
- **UI e sanitização (`packages/ui`):**
  - `sanitizeCustomCss` e `sanitizeCustomHtml` em `packages/ui/src/lib/sanitizeAuthCustom.ts` (remove `<script>`, `<iframe>`, `<form>`, handlers `on*`, `javascript:`, `@import` e `</style`).
  - `AuthShell` atualizado com suporte a layout `centered` e `split` (2 colunas no desktop, 1 no mobile), temas `gatekey`, `light`, `dark` e `system`, cores configuráveis (`pageBg`, `cardBg`, `accentColor`, `panelBg`, `panelFg`, `panelAccent`), logos extras, slogan, ocultação configurável do selo *"protegido por GateKey"* e do rodapé *"desenvolvido por mmlo"*, além do modo livre (`customCss`, `customPanelHtml`, `customHeaderHtml`, `customFooterHtml`) com hooks `data-gk-auth="*"`.
- **Telas de autenticação e Admin (`apps/web`):**
  - `LoginPage` aplica `loginPage`, adiciona botão de mostrar/ocultar senha, aviso inferior configurável (`noticeTitle`/`noticeBody`) e oculta passkey, "Esqueci a senha" e "Criar conta" conforme configuração (ocultando "Criar conta" automaticamente quando `signupMode === "invite"`).
  - `ConsentPage` e `ErrorPage` propagam o `loginPage` do client.
  - `ClientLoginPageFields` integrado na criação/edição de clients em `ClientsSection.tsx` (branding + estruturado + modo livre CSS/HTML).

## Fora

- Upload de imagens no Convex Storage (logos usam URL http(s) ou caminho relativo).
- Propagação do `loginPage` nas telas `/cadastro`, `/reset-password` e `/mfa/*` (hoje herdam apenas na entrada via OIDC em `/login`, `/consent` e `/erro`).
- Preview visual em navegador real via Claude in Chrome (não disponível nesta sessão CLI).

## Dúvidas

- Nenhuma pendência bloqueante; pronto para testar no cliente Ramirez Oficina assim que o client for configurado via painel admin ou MCP `clients_update`.
