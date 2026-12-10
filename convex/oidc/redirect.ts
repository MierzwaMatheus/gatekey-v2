import { isLoopbackRedirect } from "../lib/redirectUris";

/**
 * Validação estrita de `redirect_uri` (e `post_logout_redirect_uri`):
 * - Sem fragmento (`#`).
 * - Para HTTPS: comparação exata string a string.
 * - Para loopback IP literal (`http://127.0.0.1:<porta>/<path>` ou `http://[::1]:<porta>/<path>`):
 *   aceita qualquer porta quando o client declarou uma URI loopback com o mesmo host, path e query
 *   (RFC 8252 §7.3 / §8.3). `localhost` continua recusado.
 */
export function matchRedirectUri(requested: string, registeredList: readonly string[]): boolean {
  if (!requested || requested.includes("#")) return false;
  let reqUrl: URL;
  try {
    reqUrl = new URL(requested);
  } catch {
    return false;
  }
  if (reqUrl.hash) return false;

  if (isLoopbackRedirect(requested)) {
    for (const reg of registeredList) {
      if (!isLoopbackRedirect(reg)) continue;
      try {
        const regUrl = new URL(reg);
        if (
          reqUrl.protocol === regUrl.protocol &&
          reqUrl.hostname === regUrl.hostname &&
          reqUrl.pathname === regUrl.pathname &&
          reqUrl.search === regUrl.search
        ) {
          return true;
        }
      } catch {
        continue;
      }
    }
    return false;
  }

  return registeredList.includes(requested);
}
