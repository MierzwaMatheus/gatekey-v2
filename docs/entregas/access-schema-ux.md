# Entrega: Regras de acesso (UX de Access Schema)

## Feito

- **Português na navegação e título:** `AdminLayout` e `AccessSchemaSection` passaram a exibir **Regras de acesso** (mantendo a rota `/admin/access-schema`).
- **Modelos prontos + construtor por blocos:** 3 pontos de partida (*Acesso simples*, *Níveis de acesso* e *Acesso por entidade*), geração automática de `key` a partir do nome (editável) e vinculação de Dimensões e Modificadores em Perfis por clique ou drag-and-drop.
- **Vínculo direto com Entidades (`EntityTypesCatalog`):** lista os tipos de entidade do tenant com contagem real de itens, permite arrastar um tipo direto para Dimensões, criar um novo tipo inline sem sair da tela e abrir a tela de Entidades.
- **Regras completas do backend expostas:** cada Perfil tem seção expansível de regras avançadas (`multiple`, `exclusive`, `atLeastOne`, `managesUsers`, `defaultScopes` e `modifiers` aceitos), e Modificadores expõem `requires`.
- **Validação em tempo real + Ver JSON:** alertas inline nos blocos antes de salvar e modal somente leitura/copiar com o JSON no mesmo formato do MCP.
- **Preview ao vivo (`AccessSchemaPreview`):** painel lateral com simulador interativo da *Tela de concessão* (usando entidades reais do tenant ou exemplos) sincronizado com o *Token JWT* (aplicando os mappers configurados no client).
- **Guia visual (`AccessSchemaGuideModal`):** modal *"Como funciona?"* com fluxo `Entidades → Dimensões → Perfis → Token JWT`, explicação de cada bloco, comparativo dos 3 formatos e botão para carregar um exemplo interativo no rascunho.

## Fora

- Edição bidirecional de JSON bruto (mantido apenas visualização/cópia para conferir com o MCP, conforme combinado).
- Cadastro de itens individuais de entidade dentro da tela de Regras de acesso (mantido via atalho para `/admin/entities`).

## Dúvidas

- Nenhuma pendência aberta.
