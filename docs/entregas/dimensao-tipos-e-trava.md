# Dimensão com vários tipos, trava em entidades e nome único entre irmãs

Branch `feat/dimensao-tipos-e-trava`. Decisões tomadas com o Matheus em 2026-12-13.

## Feito

- **Nome único entre irmãs**: o mesmo pai (ou a raiz, sem pai) não tem duas filhas com o mesmo
  nome, de qualquer tipo. Compara sem acento, sem maiúsculas e sem espaços nas pontas. Vale ao
  criar, renomear e mover. Erro `ENTITY_NAME_TAKEN` (409 na API de gestão). Novo índice
  `entities.by_tenant_parent`.
- **Dimensão com vários tipos**: `entityTypes` (opcional, inclui `entityType`) aceita, por
  exemplo, área ou departamento. O token já trazia o tipo da entidade escolhida (`type`).
  Erro `INVALID_ENTITY_TYPES` se a lista não traz o tipo principal ou repete.
- **Trava da dimensão**: `within` (opcional) lista entidades; a escolha tem de estar dentro de uma
  delas, em qualquer profundidade. Vale para todos os perfis do app. Erros `INVALID_WITHIN` (trava
  vazia, repetida ou de outro tenant) e `OUTSIDE_WITHIN` (acesso fora da trava).
- **Schema não deixa acesso de fora**: trocar tipos ou trava que deixe um grant existente de fora
  é recusado (`SCHEMA_IN_USE`).
- **Entidade usada numa trava** não pode ser apagada (`ENTITY_IN_USE`).
- **Painel**: o editor do schema tem "Também aceita" (tipos extras) e "Só dentro de" (trava);
  a tela de dar acesso agrupa a lista por tipo e mostra só o que cabe na trava; convite, pedido
  de acesso e gestão delegada aceitam os tipos extras.
- Descrição da ferramenta MCP `access_schema_set` explica os dois campos.

## Fora

- Prévia do token no editor (`AccessSchemaPreview`) ainda usa só o tipo principal.
- Mover uma entidade para fora da trava de um app não é bloqueado (o acesso antigo continua até
  ser revisto). Só a criação e a troca de acesso conferem a trava.
- Gestão delegada: a lista não aplica a trava no navegador (o gestor só vê a própria árvore); o
  servidor confere ao salvar.
- Reorganizar os tenants InBot e InBot (teste) depende da publicação.

## Dúvidas

- Nenhuma em aberto no código.
