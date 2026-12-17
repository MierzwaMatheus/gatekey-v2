# Entrega: convite em nome do app, por perfil

## Feito

- Perfil do accessSchema ganhou `invite: { sender, purpose }` (opcional). Com ele, o e-mail sai
  como "<sender> te convidou para <purpose>", sem citar o tenant nem quem convidou, e a página
  `/convite` mostra o mesmo texto. Sem ele, nada muda.
- O texto é resolvido no envio e guardado no convite (`tenantInvites.presentation`): mudar o perfil
  depois não altera convites já enviados.
- Vale nos convites que já sabem o app e o perfil: gestão delegada (`/api/user-management`) com um
  único acesso e Management API (`POST /invites`).
- Painel: campos "Quem convida" e "Para quê" nas regras avançadas do perfil. MCP: `access_schema_set`.
- Validação `INVALID_INVITE_TEXT`: até 60 e 80 letras, sem vazio nem quebra de linha (vai no assunto).

## Fora

- Convite para o tenant (painel e `users_invite`): os acessos são escolhidos depois do envio, então
  segue no texto padrão.
- Remetente ("GateKey") e cabeçalho do e-mail continuam os mesmos.

## Para ligar num app

Publicar Convex e web, depois gravar `invite` no perfil. O painel antigo apaga o campo ao salvar o
schema, por isso o web precisa estar publicado antes.
