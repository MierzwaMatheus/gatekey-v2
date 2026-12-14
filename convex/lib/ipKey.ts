// Chave de IP para rate limit. IPv6 conta pela rede /64: quem tem uma rede IPv6 tem
// bilhões de endereços, e cada um contaria como uma pessoa nova.

const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;

/** Expande um IPv6 para 8 grupos em hexadecimal minúsculo, ou `null` se não for IPv6. */
function ipv6Groups(ip: string): string[] | null {
  if (!/^[0-9a-f:]+$/i.test(ip) || (ip.match(/::/g)?.length ?? 0) > 1) return null;
  const [head, tail] = ip.includes("::") ? ip.split("::") : [ip, undefined];
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const missing = 8 - left.length - right.length;
  if (tail === undefined ? missing !== 0 : missing < 1) return null;
  const groups = [...left, ...Array<string>(missing).fill("0"), ...right];
  if (groups.some((g) => !/^[0-9a-f]{1,4}$/i.test(g))) return null;
  return groups.map((g) => parseInt(g, 16).toString(16));
}

export function ipRateKey(ip: string | null | undefined): string {
  const value = ip?.trim() ?? "";
  if (IPV4.test(value)) return value;
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(value);
  if (mapped) return mapped[1]!;
  const groups = ipv6Groups(value);
  if (groups) return `${groups.slice(0, 4).join(":")}::/64`;
  return "unknown";
}
