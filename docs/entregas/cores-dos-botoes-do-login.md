# Cores dos botões e marca do app em todas as telas do login

## Feito

- Campos novos em `loginPage`: `buttonFg`, `secondaryButtonFg` e `secondaryButtonBorder` (painel, API e MCP).
- Vazios, são automáticos: texto branco ou preto, o que mais se lê sobre a cor do botão; borda neutra que
  aparece no claro e no escuro. O tema GateKey sem cor própria continua igual.
- Aviso de contraste no painel e em `loginPageWarnings` (`clients_create`/`clients_update`). Não impede salvar.
  Mede hex, `rgb()` e `hsl()` opacos; outros formatos não geram aviso.
- Marca do app em cadastro, validação de e-mail, recuperação de senha e MFA (`useAppBrand`), também quando
  o link do e-mail abre em outra aba do mesmo navegador.
- No tema claro, avisos e erros usam tons escuros; os claros eram ilegíveis.
- Autorizar aplicativo não vaza mais para o lado no celular; no tema claro, a inicial do app e o logo mmlo
  voltaram a aparecer.

## Fora

- Pedido de login vencido (10 min) ou link aberto em outro navegador: a tela aparece com a cara do GateKey.
- Acesso pendente continua só com a marca do tenant.
