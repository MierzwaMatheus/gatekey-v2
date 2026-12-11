// CORS estrito estilo Keycloak baseado em `client.webOrigins` (origens exatas + "+" derivado das redirectUris).

export function resolveClientWebOrigins(client: {
  webOrigins?: readonly string[];
  redirectUris: readonly string[];
}): Set<string> {
  const allowed = new Set<string>();
  for (const entry of client.webOrigins ?? []) {
    if (entry === "+") {
      for (const uri of client.redirectUris) {
        try {
          allowed.add(new URL(uri).origin);
        } catch {
          continue;
        }
      }
    } else if (entry) {
      allowed.add(entry);
    }
  }
  return allowed;
}

export function isOriginAllowed(
  origin: string | null,
  allowedOrigins: ReadonlySet<string>,
): boolean {
  return Boolean(origin && allowedOrigins.has(origin));
}

export function buildStrictCorsHeaders(
  origin: string | null,
  allowed: boolean,
  methods = "GET, POST, OPTIONS",
): Record<string, string> {
  if (!allowed || !origin) {
    return { Vary: "Origin" };
  }
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": methods,
    "Access-Control-Allow-Headers": "Authorization, Content-Type",
    "Access-Control-Allow-Credentials": "true",
    Vary: "Origin",
  };
}
