# Plano: login pelo celular e sessão temporária

Decisões fechadas com o Matheus em 2026-12-22. Estado: planejado, nada implementado.

## Decisões

1. **PWA no mesmo app.** Área `/celular` com duas telas: "Liberar login" e "Sessões abertas". O ícone instalado abre nela; no navegador, o GateKey segue completo.
2. **Liberar login:** digital (passkey) no celular → código de uso único, 1 min → digitado no computador → o celular mostra o aparelho que pede acesso → a pessoa escolhe o tempo e confirma.
3. **Sessão temporária** escolhida pelo celular ou no login do computador ("Este computador não é meu").
4. **Tempo fixo**, não renova com o uso. Só o celular estende, com a digital, sem novo login.
5. **Tempos:** 15 min, 1 h, 4 h, 8 h ou "Meu computador" (sessão normal). Pelo celular, 1 h já marcada. No computador, sessão normal; ao marcar "não é meu", 1 h já escolhida.
6. **Sempre bloqueado na sessão temporária:** senha, e-mail, passkeys, MFA, Google e exclusão da conta.
7. **Também bloqueado:** adicionar ou promover administradores; gerar ou trocar chaves de apps; autorizar nova conexão MCP. O resto do painel fica liberado.
8. **Sem permissões granulares.** Pouco uso real agora; reavaliar quando houver necessidade de admin limitado permanente.
9. **Encerrar à distância** qualquer sessão, pelo celular.
10. **Convite para cadastrar a digital** depois do login com senha no celular.

Premissas (padrões adotados, não perguntados): vale para todos os usuários; login liberado pelo celular dispensa MFA, como a passkey; sem notificação push.

## Desenho

- **Prazo na sessão:** `authSessionStates.temporaryUntil` (opcional). `getAuthSession` trata a sessão vencida como inexistente. Um job agendado revoga a sessão e os tokens dos apps no vencimento (`revokeOidcBySessionIds`); ao estender, o job antigo confere o prazo atual e não faz nada.
- **Apps:** emissão e renovação de token e a sessão SSO conferem o prazo atual da sessão. Não copiar o prazo para o refresh token, senão estender não alcança os apps já abertos. O access token não passa do prazo da sessão quando for possível limitar o `exp`; sem isso, um app cai em até 5 min depois.
- **Trava:** um helper único, `requirePermanentSession`, no servidor (`TEMPORARY_SESSION`). A tela só acompanha.
- **Código:** tabela própria, só com hash; uso único; limite de tentativas. O computador recebe um segredo próprio ao digitar o código e só ele conclui o login. A digital é pedida uma vez, para gerar o código, e só a sessão do celular que gerou aprova. Dar mais tempo a uma sessão pede a digital de novo.
- **Sem escalada:** sessão temporária não gera código, não aprova login e não estende sessão, nem a própria.
- **Auditoria:** código gerado, login aprovado ou recusado, sessão estendida, encerrada e vencida.

## Etapas (TDD, microcommits)

1. Sessão temporária no servidor: prazo, vencimento, SSO e tokens dos apps.
2. Trava da segurança da conta, administradores, chaves e MCP.
3. Login do computador com "Este computador não é meu" e aviso do tempo restante.
4. `/celular` instalável, "Sessões abertas", encerrar e estender.
5. "Liberar login" ponta a ponta.
6. Convite para cadastrar a digital.
7. Teste no navegador e em celular real, documentação e entrega.

## A conferir na implementação

- Todos os caminhos que promovem alguém: papel no tenant, super admin, convite com papel e perfil com `managesUsers`.
- Criar app confidencial também gera chave: entra na trava.
- Como limitar a trava do MCP à autorização de novas conexões, sem derrubar as que já existem.
- Método de login novo sobre o Convex Auth instalado (ler `node_modules/convex/docs` antes).
- Sessão que entra por senha com MFA pendente precisa levar a escolha do tempo até o fim do login.
- No iPhone, o app instalado pode pedir login próprio.
