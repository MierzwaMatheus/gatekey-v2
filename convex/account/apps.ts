// "Meus apps": qualquer usuário (não só admin) vê os apps em que tem acesso, com o endereço
// de entrada de cada um (a origem das redirect URIs, sem as de desenvolvimento local).
import type { Doc, Id } from "../_generated/dataModel";
import { query, type QueryCtx } from "../_generated/server";
import { requireVerifiedUser } from "../admin/auth";
import { isSuspendedIn } from "../suspension";

export type MyApp = {
  clientId: Id<"clients">;
  name: string;
  logoUrl: string | null;
  tenantName: string;
  /** Endereço principal para abrir o app (null se só há endereços locais). */
  url: string | null;
  /** Todos os endereços públicos do app, sem repetir. */
  urls: string[];
  /** Nomes dos perfis que a pessoa tem no app. */
  profiles: string[];
  status: "active" | "suspended";
};

function isLocal(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, "");
  return (
    host === "localhost" || host === "127.0.0.1" || host === "::1" || host.endsWith(".localhost")
  );
}

export function appOrigins(redirectUris: readonly string[]): string[] {
  const origins: string[] = [];
  for (const uri of redirectUris) {
    try {
      const url = new URL(uri);
      if (isLocal(url.hostname) || origins.includes(url.origin)) continue;
      origins.push(url.origin);
    } catch {
      // redirect inválida não vira endereço
    }
  }
  return origins;
}

export async function listMyApps(ctx: QueryCtx, userId: Id<"users">): Promise<MyApp[]> {
  const grants = await ctx.db
    .query("grants")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .collect();
  const byClient = new Map<Id<"clients">, Doc<"grants">[]>();
  for (const g of grants) byClient.set(g.clientId, [...(byClient.get(g.clientId) ?? []), g]);

  const apps: MyApp[] = [];
  for (const [clientId, clientGrants] of byClient) {
    const client = await ctx.db.get(clientId);
    if (!client || client.disabled) continue;
    const tenant = await ctx.db.get(client.tenantId);
    if (!tenant) continue;
    const schema = await ctx.db
      .query("accessSchemas")
      .withIndex("by_client", (q) => q.eq("clientId", clientId))
      .unique();
    const profileName = (key: string) => schema?.profiles.find((p) => p.key === key)?.name ?? key;
    const urls = appOrigins(client.redirectUris);
    apps.push({
      clientId,
      name: client.branding?.displayName ?? client.name,
      logoUrl: client.branding?.logoUrl ?? null,
      tenantName: tenant.name,
      url: urls[0] ?? null,
      urls,
      profiles: [...new Set(clientGrants.map((g) => profileName(g.profile)))],
      status: (await isSuspendedIn(ctx, userId, clientId)) ? "suspended" : "active",
    });
  }
  return apps.sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
}

export const list = query({
  args: {},
  handler: async (ctx): Promise<MyApp[]> => await listMyApps(ctx, await requireVerifiedUser(ctx)),
});
