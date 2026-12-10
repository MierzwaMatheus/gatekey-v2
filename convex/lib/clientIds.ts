// clientId público do client OIDC: prefixo legível + 20 caracteres base62 (~119 bits).
// Não é segredo (vai no `aud` e na URL do authorize), então o PRNG semeado do Convex
// serve dentro da mutação; a unicidade é conferida no banco.

const BASE62 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const LENGTH = 20;

export const CLIENT_ID_PREFIX = "gk_";
export const CLIENT_ID_FORMAT = /^gk_[0-9A-Za-z]{20}$/;

export function generateClientId(random: () => number = Math.random): string {
  let id = CLIENT_ID_PREFIX;
  for (let i = 0; i < LENGTH; i++) id += BASE62[Math.floor(random() * BASE62.length)];
  return id;
}
