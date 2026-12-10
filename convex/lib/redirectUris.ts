import { fail } from "./errors";

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "[::1]"]);

/**
 * Regras de redirect (RFC 8252 / OAuth 2.1): https em qualquer host; http só em
 * loopback por IP literal (`localhost` não, ver RFC 8252 §8.3); sem fragmento.
 */
export function isLoopbackRedirect(uri: string): boolean {
  try {
    const u = new URL(uri);
    return u.protocol === "http:" && LOOPBACK_HOSTS.has(u.hostname);
  } catch {
    return false;
  }
}

export function assertRedirectUris(uris: string[], { required }: { required: boolean }) {
  if (required && uris.length === 0) {
    fail("INVALID_REDIRECT_URI", "Informe ao menos um redirect URI.");
  }
  for (const uri of uris) {
    let u: URL;
    try {
      u = new URL(uri);
    } catch {
      fail("INVALID_REDIRECT_URI", `Redirect inválido: ${uri}`);
    }
    const hasWildcard = uri.includes("*");
    const validWildcard =
      !hasWildcard ||
      (!u.hostname.includes("*") &&
        !u.search &&
        u.pathname.endsWith("/*") &&
        uri.indexOf("*") === uri.length - 1);
    const ok =
      !u.hash &&
      !uri.includes("#") &&
      validWildcard &&
      (u.protocol === "https:" || (u.protocol === "http:" && LOOPBACK_HOSTS.has(u.hostname)));
    if (!ok) fail("INVALID_REDIRECT_URI", `Redirect não permitido: ${uri}`);
  }
}

/**
 * Valida `webOrigins` no estilo Keycloak:
 * - `"+"`: deriva automaticamente as origens das `redirectUris` do client.
 * - Origem exata (`https://host[:porta]` ou loopback `http://127.0.0.1[:porta]` / `http://[::1][:porta]`),
 *   sem path, query, fragmento ou curinga.
 */
export function assertWebOrigins(origins: string[]) {
  for (const origin of origins) {
    if (origin === "+") continue;
    let u: URL;
    try {
      u = new URL(origin);
    } catch {
      fail("INVALID_WEB_ORIGIN", `Web origin inválido: ${origin}`);
    }
    const ok =
      origin === u.origin &&
      !origin.includes("*") &&
      (u.protocol === "https:" || (u.protocol === "http:" && LOOPBACK_HOSTS.has(u.hostname)));
    if (!ok) fail("INVALID_WEB_ORIGIN", `Web origin não permitido: ${origin}`);
  }
}

const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);

/**
 * Valida o endpoint de back-channel logout do app: https em qualquer host; http só em
 * 127.0.0.1, localhost ou [::1] (desenvolvimento). Sem fragmento nem credenciais na URL.
 */
export function assertBackchannelLogoutUri(uri: string) {
  let u: URL;
  try {
    u = new URL(uri);
  } catch {
    fail("INVALID_BACKCHANNEL_LOGOUT_URI", `URL de logout inválida: ${uri}`);
  }
  const ok =
    !uri.includes("#") &&
    !u.username &&
    !u.password &&
    (u.protocol === "https:" || (u.protocol === "http:" && LOCAL_HOSTS.has(u.hostname)));
  if (!ok) {
    fail(
      "INVALID_BACKCHANNEL_LOGOUT_URI",
      "A URL de logout precisa ser https (http só em 127.0.0.1 ou localhost), sem credenciais nem fragmento.",
    );
  }
}
