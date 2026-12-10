import { createGateKeyAuthConfig } from "@gatekey/convex/server";

/**
 * Configuração do deployment Convex PRÓPRIO do app.
 * O GateKey apenas emite os JWTs (RS256) e publica o JWKS do tenant.
 */
export default createGateKeyAuthConfig({
  issuer: process.env.GATEKEY_ISSUER ?? "https://auth.mmlo.app/t/mmlo",
  clientId: process.env.GATEKEY_CLIENT_ID ?? "gk_meu_app",
});
