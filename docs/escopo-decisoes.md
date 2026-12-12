# GateKey v2 — decisões de escopo (grill-me, 2026-12-09)

Origem: conversa "Keycloak com Convex" (PDF) + entrevista de escopo.

| # | Tema | Decisão |
|---|---|---|
| 1 | Relação com o v1 | Do zero. O v1 (`~/PARA/01-Projetos/Programacao/Pessoais/gatekey`) só serve de fonte de peças: JWT/JWKS, rotação de chave, rate limit, MFA TOTP. |
| 2 | Público | Projeto pessoal, sem relação com a InBot. MVP com 1 tenant (o dono) e 2–3 apps próprios; schema multi-tenant desde o início. Conta Convex `pessoal`, domínio mmlo. |
| 3 | Identidade | Convex Auth v2 (`@convex-dev/auth` 2.x) para identidade global. OIDC, grants e accessSchema são código próprio. Painel admin usa `ctx.auth` direto no MVP. |
| 4 | Métodos de login | E-mail+senha (verificação e reset) e passkey. |
| 5 | MFA | TOTP + backup codes (camada própria, base no v1). Política por tenant: desligado/opcional/obrigatório. Super admin sempre obrigatório. Login por passkey dispensa MFA. MFA vale por login na central, não por app. Quem cadastrou TOTP tem o código pedido sempre, mesmo com a política desligada. |
| 6 | Acesso ao app | `signupMode` por client: `invite` (padrão) ou `open` (com `defaultProfile`, ou fica pendente). Convite para conta existente só adiciona grant. |
| 7 | Grants | Vários por usuário por client: `perfil + escopos + modificadores`. Perfis sem dimensão são exclusivos: quem tem um deles não pode ter nenhum outro grant no mesmo client (confirmado em 2026-12-09). |
| 8 | Entidades | Do tenant, com `type` e `parentId` opcional. Dimensão declara `entityType` e `dependsOn`. |
| 9 | API e MCP | Management API com `client_credentials` (escopo limitado ao tenant: entidades, convites, grants). App não cria clients nem mexe em accessSchema. MCP completo para o root: tudo o que a tela faz. |
| 10 | Isolamento de tokens | Issuer por tenant (`/t/<slug>`), `aud` = clientId, chaveiro global com `kid`, rotação a cada 90 dias com sobreposição. |
| 11 | Sessões | Refresh por evento via SDK (mudança de grant vale em 1–2s). Access token de 5 min, refresh rotativo de uso único com detecção de reuso, idle 7d, máximo 30d, SSO na central 30d/idle 7d. Bloqueio derruba refresh na hora. Configurável por client. SDK React no MVP. |
| 12 | Formato do token | Base fixa (`access`, `roles`, `grants`, `gv`, perfil) + mappers configuráveis por client. |
| 13 | Mappers | Declarativos, sem código: liga/desliga blocos, renomear, achatar grants por molde, claim fixa, atributo do usuário (`metadata` livre no perfil), preset compatível com Keycloak. `gv`, `iss`, `aud`, `sub` e `exp` são intocáveis. |
| 14 | Fluxos OAuth | MVP: Authorization Code + PKCE, refresh, `client_credentials`, logout (RP-initiated). Clients SPA públicos e redirect loopback (`127.0.0.1`) para CLIs/skills. Device flow na fase 2. Não interfere nos MCPs (`@convex-dev/mcp` tem OAuth próprio; muda só o `getUserId`). |
| 15 | Apps no MVP | Migrar Tucano e MY·SHORT (hoje em `@convex-dev/auth` 0.0.80). O dono é o único usuário do Tucano (confirmado). |
| 16 | Migração | Por app, MY·SHORT primeiro. Feito em dez/2026 como virada direta (sem convivência): só o GateKey entra, o login e o cadastro antigos saem, a conta do app é ligada ao `sub` pelo e-mail no primeiro login e o agente confere o acesso no GateKey com a credencial de servidor. Roteiro em `docs/migracao.md`. A senha migra: o hash do login antigo (lucia Scrypt) vira PHC e o GateKey aceita a mesma senha (`scripts/migrate-legacy-auth`). GateKey só recebe app real em produção estável. |
| 17 | Login e branding | Domínio `auth.mmlo.app`. Branding configurável por tenant/client (logo, cor, nome, remetente); padrão = identidade do GateKey (ver #21). E-mails pelo Resend do mmlo.app. Domínio próprio de cliente fica fora. |
| 18 | Stack | Convex (`pessoal`, dev + prod), Vite + React + TS (SPA com `/login`, `/consent`, `/admin`), endpoints OIDC em HTTP actions publicados como `auth.mmlo.app/t/<slug>/...` por rewrite da Vercel (primeiro teste ponta a ponta: issuer igual ao `.well-known`), MCP via `@convex-dev/mcp`, monorepo pnpm (`convex/`, `apps/web`, `packages/sdk-react`, `packages/sdk-convex`), Vercel pessoal, Vitest + `convex-test` com TDD. |
| 19 | Recorte | Dentro: audit log (Convex, painel e MCP), rate limit (login, reset, `/token`), tela de conta do usuário (senha, passkeys, MFA, sessões, sair de todos). Fora: impersonação, admin delegado, webhooks, device flow + CLI, login social, cold storage, export de usuários. |
| 20 | Base visual | `packages/ui` próprio: Tailwind v4 + shadcn/Radix + tokens e linguagem do site público mmlo.app (esquema neon do tema cyberpunk do Rubrica: `#141414`/`#0A0A0A`, roxo `#B670F8`, lima `#BEF264`, ciano `#22D3EE`, Chakra Petch, HUD, títulos `/* ... */`). Volume expressivo em login/consentimento, contido no painel. Sem landing pública. |
| 21 | Marca e layout | GateKey é submarca do dono: identidade idêntica à do mmlo, só o logo muda (logo do GateKey, criado pelo dono). Painel com sidebar à moda do site: logo GateKey, avatar do usuário logado e "desenvolvido por" + logo mmlo no pé. Login com o logo GateKey em destaque e rodapé discreto "desenvolvido por". Tenant com branding próprio mostra "protegido por GateKey". |
| 22 | User-prefs | Trazido do `packages/user-prefs` (código do dono, licenciado à InBot; uso livre), adaptado ao GateKey, completo no MVP: preferências globais (foto, nome, tema, cor de destaque), `userPrefsMode` por client (`shared`/`own`/`off`), novidades e notificações com público por client e por grant. Troca o Keycloak pelo usuário do GateKey e `targetApps` pelos clients. Componentes no SDK (`UserMenu`, `NotificationBell`, `WhatsNew`); publicação pelo painel e pelo MCP. O SDK usa uma conexão Convex só para o GateKey (refresh por evento + prefs + notificações). |
| 24 | Redirect e origens por client | Estilo Keycloak: valid redirect URIs com comparação exata ou curinga só no fim do path (`https://app/*`), nunca no host; mesma regra no logout; web origins por client (`+` deriva das redirects) para CORS. Login só emite code para quem tem acesso ao client (`resolveAccess`); refresh revalida o acesso. (2026-12-09) |
| 23 | Notificação pelos apps | Management API com escopo `notifications:write`: o app só notifica usuários com grant nele e só no próprio client; a notificação leva o app de origem e entra no audit log. |
| 25 | ID público do client | Definido pelo admin, legível (ex.: `myshort`), como o client ID do Keycloak: letras minúsculas, números e hífen; único no tenant; não muda depois de criado. Aparece igual na URL de login e no `aud` do token. (2026-12-10) |
| 26 | Tela de usuários | Lista central dos usuários do tenant. Clicar no usuário abre um painel lateral com **todos os apps do tenant** de uma vez; cada app mostra um formulário gerado do seu accessSchema: app simples = liga/desliga o acesso; app com níveis = escolher perfil (ex.: root/admin/usuário), a entidade de cada dimensão (ex.: departamento) e os modificadores/escopos (ex.: homologação, edição). Conceder e revogar ali mesmo, sem digitar ID e sem escolher client antes. Convites e aprovações usam seletor de usuário, nunca ID. (2026-12-10) |
| 27 | Acesso em lote por app | Na lista de Clients, cada app abre `/admin/clients/:id/acessos`: níveis de acesso do app, quem já tem acesso (uma linha por grant, com convidados) e montagem de lote. Base = 1 grant (perfil fixo + entidades + escopos + modificadores); a linha de cada pessoa guarda só a diferença e acompanha a base no resto. Soma aos grants atuais; conflito por linha antes de salvar (perfil exclusivo: substituir ou tirar; duplicado: fica de fora). Entram usuários do tenant e convidados pendentes; suspensos no app ficam desabilitados; e-mail colado desconhecido fica de fora. Revogar em lote por grant, com bloqueio de `atLeastOne`. Tudo ou nada, até 200 pessoas, com confirmação. Só super admin e admin do tenant; MCP `access_bulk_*`. Sem modelo salvo. Auditoria com `source: "bulk"` + `batchId`. (2026-12-12) |

## Fases

1. **MVP** — tudo acima, terminando com Tucano e MY·SHORT logando pelo GateKey (login, MCP e skill de terminal) e o login antigo removido.
2. **Fase 2** — device flow + CLI do GateKey, webhooks, impersonação.
3. **Fase de clientes** — admin delegado por tenant, domínio e remetente próprios, export de usuários, login social.

## Pendências

- Antes do primeiro comando Convex: `npx convex@latest account select pessoal` na raiz (o repo está fora de `Programacao/Pessoais`).
- Repo no GitHub pela conta pessoal (`gh-pessoal`).
