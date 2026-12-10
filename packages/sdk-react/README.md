# @gatekey/react

SDK React do GateKey: login OIDC com PKCE, sessão, `useGateKey()`, `useAccess()` e
`<RequireAccess>`. Guia completo: `docs/sdk.md` do repositório do GateKey.

## Erros do login em pt-BR

`useGateKey().error` é um `GateKeyError`: `message` já vem em pt-BR e amigável, `code` traz o
código técnico (`access_denied`, `login_required`, `state_mismatch`, `network_error`...).

```tsx
import { describeGateKeyError, useGateKey } from "@gatekey/react";

const { error } = useGateKey();
if (error) {
  const { message, code } = describeGateKeyError(error, { appName: "MY·SHORT" });
  // message: "Seu acesso ao MY·SHORT está suspenso. Fale com quem administra o app."
  // code: "access_denied" (mostre num detalhe discreto, para o suporte)
}
```

`describeGateKeyError(error, { appName? })` aceita qualquer erro (do retorno OIDC, da troca do
code, da renovação ou de rede) e devolve `{ message, code? }`, sem expor texto técnico nem texto
arbitrário da URL: a descrição do retorno (`error_description`) só é aceita em `access_denied`
quando o `state` confere com a transação de login iniciada pelo navegador; fora disso, sempre sai a
frase fixa em pt-BR.

## Licença

MIT
