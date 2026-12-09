# GateKey v2 — plano de execução do MVP

Fonte do escopo: `docs/escopo-decisoes.md` (decisões #1–#23). Cada tarefa roda num worktree próprio, com TDD (Vitest + `convex-test`) e microcommits. O agente principal revisa cada entrega (diff, testes) antes de integrar na `main`.

## Níveis de agente

| Nível | Quando | Agente |
|---|---|---|
| N1 | O mais complexo / chato | Antigravity `gemini-4-neon-medium` |
| N2 | Complexo | Claude Opus 5.5 |
| N3 | Rotina de codificação | Antigravity `gemini-4-hydrogen-medium` |
| N4 | Desenvolvimento simples | Claude Sonnet |
| N5 | Levantamento | Claude Haiku |

## Ondas

| Onda | Tarefa | Decisões | Nível | Depende de |
|---|---|---|---|---|
| 0 | T0 Monorepo pnpm: `convex/`, `apps/web` (Vite+React+TS), `packages/{ui,sdk-react,sdk-convex}`, Vitest + `convex-test`, TS strict, lint | #18 | N3 | — |
| 0 | T0b Conta Convex `pessoal` + deployment dev (`convex dev --once`) | #18 | principal | T0 |
| 1 | T1 Schema multi-tenant: tenants, clients, perfis de usuário, entidades, dimensões, accessSchema, grants, convites, audit log | #2 #6–#8 #19 | N2 | T0 |
| 1 | T2 Chaveiro JWT/JWKS global com `kid`, rotação 90d com sobreposição (peças do v1) | #1 #10 | N2 | T0 |
| 1 | T3 `packages/ui`: Tailwind v4, shadcn/Radix, tokens neon do mmlo, Chakra Petch, componentes HUD | #20 #21 | N3 | T0 |
| 1 | T4 Convex Auth v2: e-mail+senha (verificação e reset via Resend) e passkey | #3 #4 | N1 | T0 |
| 2 | T5 OIDC: discovery/JWKS por issuer `/t/<slug>`, authorize Code+PKCE, token, refresh rotativo com detecção de reuso, `client_credentials`, logout RP-initiated, loopback, sessões e SSO, rewrite Vercel | #10 #11 #14 #18 | N1 | T1 T2 T4 |
| 2 | T6 MFA TOTP + backup codes + política por tenant | #5 | N2 | T1 T4 |
| 2 | T7 Grants, perfis exclusivos, dimensões, `signupMode`, convites | #6–#8 | N2 | T1 |
| 2 | T8 Rate limit (login, reset, `/token`) e gravação do audit log | #19 | N4 | T1 |
| 3 | T9 Formato do token + mappers declarativos (preset Keycloak) | #12 #13 | N2 | T5 T7 |
| 3 | T10 Telas `/login`, `/consent` e conta do usuário | #17 #19 #21 | N3 | T3 T5 T6 |
| 3 | T11 Painel `/admin` (sidebar, tenants, clients, usuários, grants, audit) | #21 | N3 | T3 T7 |
| 3 | T12 Management API (`client_credentials`, `notifications:write`) | #9 #23 | N4 | T5 T7 |
| 3 | T13 MCP do root (tudo que o painel faz) | #9 | N3 | T11 |
| 4 | T14 SDK React + `sdk-convex` (refresh por evento, conexão Convex própria) | #11 #22 | N1 | T5 T9 |
| 4 | T15 User-prefs portado (prefs, novidades, notificações, `UserMenu`, `NotificationBell`, `WhatsNew`) | #22 #23 | N2 | T14 |
| 5 | T16 Deploy prod GateKey em `auth.mmlo.app` | #17 #18 | principal (com ok) | T1–T15 |
| 5 | T17 Migração MY·SHORT (convivência → virada → limpeza) | #15 #16 | N2 + principal | T16 |
| 5 | T18 Migração Tucano | #15 #16 | N2 + principal | T17 |

## Critério de pronto do MVP

- Testes verdes em todos os pacotes; cada fluxo OAuth do #14 com teste ponta a ponta.
- Primeiro teste ponta a ponta: `iss` do token igual ao do `.well-known` sob `auth.mmlo.app/t/<slug>`.
- Telas testadas no navegador (Claude in Chrome).
- MY·SHORT e Tucano logando pelo GateKey (login, MCP e skill de terminal) e login antigo removido.
- Revisão final por um agente que não fez o trabalho.

## Regras para os agentes

- Não publicam em produção, não mergeiam, não mexem em conta/deploy Convex nem na Vercel: isso é do principal.
- TDD: teste falhando antes do código. Microcommits em Conventional Commits.
- Ao terminar, deixam um resumo em `docs/entregas/<tarefa>.md` (o que fez, o que ficou de fora, dúvidas).
