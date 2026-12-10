# Melhoria de UX em Entidades (hierarquia, filtros e paridade MCP)

## Feito

- **Backend (`convex/entities.ts`, `convex/admin/entities.ts`)**
  - Adicionada `entities.listAll` (e exposta em `admin.entities.listAll`) para carregar todas as entidades do tenant em uma única query.
  - Expostas `admin.entities.update` e `admin.entities.remove` no painel admin, reutilizando as validações existentes (anti-ciclo, unicidade de `externalId`, trava de exclusão com filhos ou grants/convites vinculados).
  - Adicionado `auditOrigin` opcional em `entities.update` e `entities.remove`.
- **MCP (`convex/mcpOps.ts`, `convex/mcp.ts`, `docs/mcp.md`)**
  - Adicionadas as tools `entities_list_all`, `entities_update` e `entities_remove` (exige `confirm: true`).
- **Frontend (`apps/web/src/pages/admin/EntitiesSection.tsx`, `ParentEntitySelect.tsx`, `EntityTreeRow.tsx`, `entityTree.ts`)**
  - Seletor de pai por nome agrupado por tipo (com filtro rápido por tipo/nome quando há mais de 6 entidades e proteção contra ciclo na edição), substituindo o input de ID manual.
  - Filtros dinâmicos por pai na aba de cada tipo (`Todos`, `Sem pai`, `Com pai`, chips gerados dinamicamente por pai presente + busca por nome/`externalId`).
  - Expansão recursiva inline na linha mostrando contagem de filhos, filhos agrupados por tipo e botão `+ Nova entidade aqui` com formulário inline de criação sequencial (pai travado + pré-seleção de tipo).
  - Modais de edição (`nome`, `externalId`, `pai`) e exclusão na tela.

## Fora / Pendente

- Não publicado em produção nem mergeado na `main` (trabalho na branch local `feat/entities-hierarchy-ux`).
