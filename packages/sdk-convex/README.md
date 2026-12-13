# @gatekey/convex

Integração do GateKey com o backend Convex de um app: `auth.config.ts`, guardas de acesso no
servidor e o corte imediato por back-channel logout. Licença MIT.

```ts
// convex/auth.config.ts
import { createGateKeyAuthConfig } from "@gatekey/convex/server";

export default createGateKeyAuthConfig({
  issuer: "https://auth.mmlo.app/t/mmlo",
  clientId: "meuapp",
});
```

```ts
// dentro de uma query ou mutation
import { requireAccess } from "@gatekey/convex/server";

const { identity, access } = await requireAccess(ctx, {
  profile: "gerente",
  permission: "pedidos:ler",
});
```

## Corte imediato (back-channel logout)

Depois que o GateKey suspende a pessoa ou tira o acesso dela ao app, o access token que ela já
tem seguiria válido até vencer. O GateKey avisa o app (POST com `logout_token`) e o app recusa
tokens com `gv` menor que o do aviso.

```ts
import {
  GateKeyLogoutTokenError,
  getAccessFromIdentity,
  isTokenRevoked,
  verifyLogoutToken,
} from "@gatekey/convex/server";

// Na rota HTTP POST que recebe o aviso:
const { sub, gv, iat, jti } = await verifyLogoutToken({
  token, // campo `logout_token` do formulário
  issuer: "https://auth.mmlo.app/t/mmlo",
  clientId: "meuapp",
  // jwksUrl opcional (padrão: <issuer>/jwks)
}); // lança GateKeyLogoutTokenError se algo falhar
// grave { sub, gv, revokedAt: Date.now() } (guarde o maior gv por sub)

// No helper que resolve o usuário, a cada requisição:
const { gv: tokenGv } = getAccessFromIdentity(identity); // claim `gv` do access token
if (isTokenRevoked({ tokenGv }, revocation)) throw new Error("Acesso revogado.");
```

- `verifyLogoutToken` confere assinatura (JWKS do tenant, RS256), `iss`, `aud`, `exp`,
  `typ: logout+jwt`, o evento `http://schemas.openid.net/event/backchannel-logout` e a ausência
  de `nonce`.
- `isTokenRevoked({ tokenGv, tokenIat }, revocation)` é uma conferência pura: `true` quando
  `tokenGv < revocation.gv`. Sem `gv` no token, compara `tokenIat` (segundos) com
  `revocation.revokedAt` (ms).

Passo a passo completo (tabela de revogações, rota HTTP, helper e cadastro da URL no GateKey):
[`docs/sdk.md`, seção 13](../../docs/sdk.md).
