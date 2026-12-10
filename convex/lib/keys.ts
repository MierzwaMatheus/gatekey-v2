import { fail } from "./errors";

/** Chaves de perfil, escopo, modificador, dimensão e tipo de entidade. */
const KEY = /^[a-z][a-z0-9_:.-]{0,63}$/;

export function assertKey(key: string, what: string) {
  if (!KEY.test(key)) {
    fail("INVALID_KEY", `${what} "${key}": comece com letra minúscula; use a-z, 0-9, _ : . -`);
  }
}
