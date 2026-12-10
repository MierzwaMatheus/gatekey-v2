# Exemplo mínimo — React + Convex com GateKey

Exemplo de referência mostrando como um app com **deployment Convex próprio** autentica usuários via GateKey usando `@gatekey/react` e `@gatekey/convex`.

## Arquivos

- `convex/auth.config.ts` — configura o provider `customJwt` (RS256 + JWKS do tenant) no deployment Convex do app.
- `convex/orders.ts` — exemplo de verificação de acesso no servidor com `requireAccess(ctx, { profile, scope, dimension })`.
- `src/main.tsx` — envolve o app com `<GateKeyProvider>` e `<ConvexProviderWithAuth useAuth={useConvexAuthFromGateKey}>`.
- `src/App.tsx` — uso de `useGateKey()`, `useAccess()` e `<RequireAccess>`.

Veja o passo a passo completo em [`docs/sdk.md`](../../docs/sdk.md).
