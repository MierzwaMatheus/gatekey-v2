import { isLoopbackRedirect } from "../lib/redirectUris";

/**
 * Validação estrita de `redirect_uri` (e `post_logout_redirect_uri`):
 * - Sem fragmento (`#`) e nunca `http:` fora de loopback IP literal (`127.0.0.1` / `[::1]`).
 * - Comparação exata como padrão.
 * - Curinga estilo Keycloak aceito APENAS no fim do path (`/*`), exigindo mesmo esquema,
 *   host e porta exatos (nunca curinga em host, nunca escape por subdomínio).
 * - Para loopback IP literal (`http://127.0.0.1:<porta>/<path>` ou `http://[::1]:<porta>/<path>`):
 *   aceita qualquer porta quando o client declarou uma URI loopback com o mesmo host e path
 *   (exato ou prefixo `/*`), conforme RFC 8252 §7.3 / §8.3. `localhost` continua recusado.
 */
export function matchRedirectUri(requested: string, registeredList: readonly string[]): boolean {
  if (!requested || requested.includes("#") || requested.includes("*")) return false;
  let reqUrl: URL;
  try {
    reqUrl = new URL(requested);
  } catch {
    return false;
  }
  if (reqUrl.hash) return false;

  const reqIsLoopback = isLoopbackRedirect(requested);
  if (reqUrl.protocol !== "https:" && !reqIsLoopback) {
    return false;
  }

  for (const reg of registeredList) {
    if (!reg || reg.includes("#")) continue;

    // Comparação exata (para HTTPS ou loopback exato)
    if (!reg.includes("*") && !reqIsLoopback && reg === requested) {
      return true;
    }

    let regUrl: URL;
    try {
      regUrl = new URL(reg);
    } catch {
      continue;
    }

    // Nunca aceita curinga no host
    if (regUrl.hostname.includes("*")) continue;

    const regIsLoopback = isLoopbackRedirect(reg);
    if (regUrl.protocol !== "https:" && !regIsLoopback) continue;
    if (reqUrl.protocol !== regUrl.protocol) continue;
    if (reqUrl.hostname !== regUrl.hostname) continue;

    // Porta exata para HTTPS; qualquer porta para loopback IP literal (RFC 8252)
    if (!reqIsLoopback && reqUrl.port !== regUrl.port) continue;

    if (reg.includes("*")) {
      // Curinga válido somente no fim do path (`/*`) e sem query na regra
      if (regUrl.search || !regUrl.pathname.endsWith("/*") || reg.indexOf("*") !== reg.length - 1) {
        continue;
      }
      const prefix = regUrl.pathname.slice(0, -1); // mantém a barra final "/"
      if (reqUrl.pathname.startsWith(prefix)) {
        return true;
      }
    } else if (reqUrl.pathname === regUrl.pathname && reqUrl.search === regUrl.search) {
      return true;
    }
  }

  return false;
}
