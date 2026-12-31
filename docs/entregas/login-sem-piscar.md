# Login sem piscar e sem erro falso

## Feito

- Login, consentimento, erro e acesso pendente esperam a marca do app numa tela neutra
  (`AuthLoading`) e a mantêm até o navegador sair para o app.
- O servidor encerra o pedido na mesma transação em que responde, e a consulta reativa pode mostrar
  o pedido encerrado antes da resposta. Corrigido em login, consentimento, login pelo celular,
  convite, conexão de agente e cadastro do MFA (que podia pular os códigos de recuperação).
- `/erro` só mostra o motivo depois de saber qual é.
- Testes: `apps/web/src/pages/auth/loginRace.test.tsx`.

## Fora

- MFA, cadastro e recuperação de senha continuam com a identidade do GateKey.
- A espera neutra usa o fundo escuro padrão; num login claro, ainda há a troca de escuro para claro.
- `@gatekey/react`: em StrictMode (só em desenvolvimento) o callback é processado duas vezes e a
  segunda falha com `invalid_callback`.
