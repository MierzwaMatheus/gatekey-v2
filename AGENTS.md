<!-- BEGIN:convex-agent-rules -->

## This is NOT the Convex you know

<!-- prettier-ignore -->
This version of Convex may differ from your training data: APIs, conventions and
recommended components may all have changed. Before writing any Convex code,
read `node_modules/convex/docs/what-to-use-when.md` first, then the relevant
guide in `node_modules/convex/docs/`. They match the installed version.

`node_modules/convex/docs/index.md` lists every page.

`npx convex dev` adds this block back if it's removed, so commit it with your
work.

<!-- To turn this off, run npx convex ai-files disable. -->
<!-- END:convex-agent-rules -->

## GateKey v2 — regras do projeto

- Escopo: `docs/escopo-decisoes.md`. Plano e ondas: `docs/plano-execucao.md`.
- TDD obrigatório (Vitest + `convex-test`): teste falhando antes do código.
- Microcommits no projeto inteiro (agentes e principal): um commit por passo pequeno e coerente (teste vermelho, código verde, refatoração), em Conventional Commits. Nada de commit único no fim da tarefa. Integração na `main` preserva os commits (sem squash).
- Cada área declara suas tabelas em `convex/schema/<area>.ts` (exporta um objeto de tabelas) e só adiciona uma linha de spread em `convex/schema.ts`. Não reescreva tabelas de outra área.
- Convex: só `npx convex codegen` é permitido aos agentes (com o `.env.local` copiado da raiz do repo principal). Proibido `convex dev`, `deploy`, `run`, `import`, login ou trocar de conta.
- Agentes não publicam, não mergeiam, não mexem na Vercel nem no GitHub remoto.
- Máquina compartilhada (18 núcleos): rode `pnpm test` no máximo uma vez por passo, nunca vários em paralelo nem em modo watch; o Vitest já está limitado a 4 workers.
- Ao terminar: `pnpm test`, `pnpm typecheck` e `pnpm lint` verdes, e um resumo em `docs/entregas/<tarefa>.md` (feito, fora, dúvidas).
