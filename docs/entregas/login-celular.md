# Login pelo celular e sessão temporária (#31)

## Feito

- **Sessão temporária:** 15 min, 1 h, 4 h ou 8 h, prazo fixo. Escolhida no login ("Este computador não é meu") ou no celular. Vencida, para de valer na hora no GateKey; um job encerra a sessão e os apps abertos por ela. O token dos apps nunca passa do prazo.
- **Bloqueios na temporária:** senha, e-mail, passkeys, MFA, Google, exclusão da conta, promover administrador (super admin, admin de tenant e perfil com `managesUsers`), gerar ou trocar chave de app e nova conexão MCP.
- **Login pelo celular:** `/celular` gera um código de 8 dígitos com a digital (1 min, uso único, só hash no banco). O computador digita, o celular mostra o aparelho e aprova com o tempo escolhido.
- **Sessões abertas no celular:** encerrar e dar mais tempo (com a digital).
- **Convite da digital** depois de entrar com senha no celular.
- **Android:** `/celular` cadastra uma passkey presa ao aparelho (não descobrível), porque a comum o Chrome manda para o gerenciador de senhas. O e-mail fica guardado no aparelho para o login sem digitar. "Minha conta" continua cadastrando a passkey comum.
- **App instalável:** o ícone abre em `/celular`.
- **MCP:** `me_list_sessions` e `me_revoke_session`.

## Fora

- Permissões granulares por login e notificação push (decisão).
- A API HTTP de gestão de usuários, usada por dentro dos apps, não sabe se a sessão é temporária: um gestor numa sessão temporária ainda pode dar perfil de gestor por ela.
- "Esqueci a senha" continua valendo para quem tiver o e-mail aberto no mesmo computador.

## Dúvidas e limites

- Quem é obrigado a ter MFA e ainda não cadastrou não conclui o cadastro numa sessão temporária: precisa fazer isso no próprio aparelho antes.
- Sessões abertas antes desta entrega aparecem sem o nome do aparelho.
- Publicado em dev e produção em 2026-12-22. O fluxo completo foi testado em dev com leitor de digital simulado.
