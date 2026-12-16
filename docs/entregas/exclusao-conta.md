# Exclusão da própria conta (#29)

## Feito
- Minha conta ganhou a "Zona de perigo": a pessoa digita o e-mail da conta, recebe um código de 6 dígitos (vale 15 min) e confirma. Vale para conta com senha, só passkey ou só Google.
- Código errado devolve as tentativas restantes; na 5ª o pedido cai e é preciso pedir outro código.
- O último super admin não consegue pedir nem confirmar a exclusão.
- A exclusão apaga: e-mails, senha (o hash é trocado por um aleatório, porque o componente de senha não tem "apagar"), passkeys, Google, MFA, sessões do GateKey e dos apps, refresh tokens, consentimentos, acessos (grants, clientAccess, bloqueios), papéis (tenant, super admin), perfil, preferências e foto, convites e importações pelo e-mail, e por fim o usuário.
- Cada app onde a pessoa tinha acesso recebe o logout por back-channel (sobe o `gv`).
- O audit log ganha `account.deleted` (ator sistema) e um job em lotes troca o e-mail da pessoa por "usuário excluído" nos detalhes das linhas antigas.
- O login mostra "Sua conta foi excluída." e a política de privacidade aponta para a exclusão em Minha conta.

## Fora
- MCP (decisão #29: exceção registrada).
- Aviso aos apps para apagarem os dados deles (só o logout vai).
- Códigos de autorização OIDC ainda não trocados (vivem segundos) não são apagados; viram inúteis porque o usuário some.

## Dúvidas
- A exclusão passa por cima do `atLeastOne` dos apps: se a pessoa era a única com um perfil obrigatório, o app fica sem ninguém nesse perfil até o admin agir.
