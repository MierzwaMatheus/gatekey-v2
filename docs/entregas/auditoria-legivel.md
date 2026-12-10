# Auditoria legível

## Feito
- `audit.searchLabeled` (convex/audit.ts + convex/lib/auditLabels.ts): mesma busca de `audit.search`, com `labels` em cada evento: ator (usuário, app ou "Sistema"), alvo (usuário, app, tenant), pessoa citada em `details.userId`, app (nome + publicId), tenant (nome + slug) e perfil. Leitura em lote com cache por id. Nome vem de `userPrefs` global, mais o e-mail principal verificado; sem nome usa o e-mail; conta apagada vira "Conta removida".
- Painel (`admin.audit.search`) e MCP (`audit_search`) usam a consulta nova; a autorização não mudou (admin do tenant). Os ids continuam no resultado.
- Tela: uma frase em pt-BR por linha (`apps/web/src/pages/admin/auditText.ts`), horário à direita, código da ação e ids em "Ver detalhes". Filtro por ação virou seletor com rótulos legíveis.
- Antes: `user.suspended ator:user(jn719x…) alvo:user(jn75h6…)`. Depois: "Ana Ribeiro suspendeu o acesso de Bruno Costa ao MY·SHORT".

## Fora
- Eventos cujo alvo é um id interno sem nome (convite, sessão, código OIDC) mostram só a frase da ação; o e-mail do convite aparece quando está em `details.email`.
- Ação sem regra cai em "<ator> fez a ação <código>" e não aparece no seletor.
- Nome do perfil do grant é o texto salvo em `details.profile` (não há tabela de nomes de perfil).

## Dúvidas
- Vale um campo livre de ação para códigos novos sem regra no seletor?
- `npx convex codegen` imprimiu "Uploading functions to Convex" ao rodar; se isso publicou em algum deployment dev, vale conferir.
