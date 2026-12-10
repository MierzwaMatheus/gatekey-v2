# Integração do Códice e do Antares ao GateKey (10/12/2026)

## Feito
- **Códice** (`codice`, codice.mmlo.app): GateKey é o único login; ver e gravar exigem `codice:read`/`codice:write`;
  o agente MCP confere o acesso no GateKey a cada uso (credencial de servidor); corte imediato por back-channel.
  Perfil `usuario`, cadastro aberto.
- **Antares** (`antares`, antares-psi.vercel.app): conta opcional pelo GateKey para salvar guildas na nuvem.
  `redirectUri` na raiz (`/`), sem rota de callback. Entrada silenciosa só para quem já entrou no aparelho
  (quem joga sem conta não é desviado). Perfil `jogador`, cadastro aberto.
- Contas importadas com `scripts/migrate-legacy-auth` (Códice 2, Antares 3; Gustavo, que estava nos dois, ficou com a senha do Códice).
- Ensaio completo no GateKey de dev (`precise-ibis-124`) antes da produção: contas de teste importadas
  entraram com a senha antiga e viram os dados delas.

## Armadilhas achadas
- **Retorno da entrada silenciosa sem sessão trava em `/callback`.** O SDK volta com `error=login_required`,
  marca `unauthenticated` sem erro e sem passar por `loading`; a página de retorno que só sai com `error`
  fica em "Entrando…". O Códice resolve esperando o SDK limpar o endereço. Tucano e MY·SHORT têm a mesma
  página e o mesmo problema. Correção definitiva sugerida no SDK: expor um estado "inicializado".
- **E-mail com maiúsculas no login antigo.** O `account.ensure` buscava só pelo e-mail em minúsculas;
  conta antiga gravada como digitada caía em conta nova. O Antares compara sem diferenciar maiúsculas
  (Códice já guardava em minúsculas). Vale conferir no Tucano e no MY·SHORT.
- **GateKey de dev desatualizado** recusava a autorização (`browserBinding`); `convex dev --once` com a `main` resolveu.

## Fora
- Tool MCP para o Antares (o jogo não tem MCP).
- Domínio `mmlo.app` para o Antares.

## Dúvidas
- "Sair" num app fecha só o app; a sessão do GateKey continua e "Entrar" volta direto. É o comportamento desejado?
