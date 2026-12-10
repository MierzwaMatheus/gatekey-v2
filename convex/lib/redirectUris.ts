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

function isPrivateOrReservedIpv4(a: number, b: number): boolean {
  return (
    a === 0 || // 0.0.0.0/8
    a === 10 || // 10.0.0.0/8
    a === 127 || // 127.0.0.0/8
    (a === 169 && b === 254) || // 169.254.0.0/16 (link-local / metadata)
    (a === 172 && b >= 16 && b <= 31) || // 172.16.0.0/12
    (a === 192 && b === 168) // 192.168.0.0/16
  );
}

function parseIpv4(host: string): [number, number, number, number] | null {
  const parts = host.split(".");
  if (parts.length !== 4) return null;
  const nums: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (n < 0 || n > 255) return null;
    nums.push(n);
  }
  return [nums[0]!, nums[1]!, nums[2]!, nums[3]!];
}

function parseIpv6Hextets(raw: string): number[] | null {
  const [leftRaw, rightRaw, ...extra] = raw.split("::");
  if (extra.length > 0) return null;
  const left = leftRaw ? leftRaw.split(":") : [];
  const right = rightRaw !== undefined ? (rightRaw ? rightRaw.split(":") : []) : null;
  const missing = right === null ? 0 : 8 - (left.length + right.length);
  if (missing < 0 || (right === null && left.length !== 8)) return null;
  const groups = right === null ? left : [...left, ...Array<string>(missing).fill("0"), ...right];
  const out: number[] = [];
  for (const g of groups) {
    if (!/^[0-9a-f]{1,4}$/i.test(g)) return null;
    out.push(Number.parseInt(g, 16));
  }
  return out;
}

function isBlockedBackchannelHost(hostname: string): boolean {
  const normalized = hostname.toLowerCase().replace(/\.+$/, "");
  if (normalized === "localhost" || normalized.endsWith(".localhost")) {
    return true;
  }

  const ipv4 = parseIpv4(normalized);
  if (ipv4) {
    return isPrivateOrReservedIpv4(ipv4[0], ipv4[1]);
  }

  if (normalized.startsWith("[") && normalized.endsWith("]")) {
    const inner = normalized.slice(1, -1);
    const h = parseIpv6Hextets(inner);
    if (!h) return true; // IPv6 malformado: fail closed
    const allZeroPrefix = h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0;
    // :: (unspecified) e ::1 (loopback)
    if (allZeroPrefix && h[5] === 0 && h[6] === 0 && (h[7] === 0 || h[7] === 1)) {
      return true;
    }
    // fc00::/7 (unique local)
    if ((h[0]! & 0xfe00) === 0xfc00) {
      return true;
    }
    // fe80::/10 (link-local)
    if ((h[0]! & 0xffc0) === 0xfe80) {
      return true;
    }
    // ::ffff:0:0/96 (IPv4-mapped IPv6)
    if (allZeroPrefix && h[5] === 0xffff) {
      const a = (h[6]! >> 8) & 0xff;
      const b = h[6]! & 0xff;
      return isPrivateOrReservedIpv4(a, b);
    }
  }

  return false;
}

/**
 * Valida o endpoint de back-channel logout do app: apenas `https`, sem credenciais,
 * sem fragmento e nunca apontando para `localhost` ou IPs privados/loopback/link-local/metadata.
 */
export function isValidBackchannelLogoutUri(uri: string): boolean {
  let u: URL;
  try {
    u = new URL(uri);
  } catch {
    return false;
  }
  return (
    u.protocol === "https:" &&
    !uri.includes("#") &&
    !u.username &&
    !u.password &&
    !isBlockedBackchannelHost(u.hostname)
  );
}

export function assertBackchannelLogoutUri(uri: string) {
  if (!isValidBackchannelLogoutUri(uri)) {
    fail(
      "INVALID_BACKCHANNEL_LOGOUT_URI",
      "A URL de logout precisa ser https em host público, sem credenciais nem fragmento.",
    );
  }
}
