// Rótulos legíveis do audit log, resolvidos no servidor em lote (cada id é lido uma vez por consulta).
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { getPrimaryEmail } from "./userEmails";

export const REMOVED_ACCOUNT = "Conta removida";

export type PersonLabel = { label: string; email: string | null };
export type AuditLabels = {
  actor: PersonLabel & { kind: "user" | "client" | "system" };
  /** Alvo da ação, quando for algo que sabemos nomear (usuário, client, tenant). */
  target: ({ type: string } & PersonLabel) | null;
  /** Pessoa citada nos detalhes (`details.userId`), ex.: dona do grant ou do pedido de acesso. */
  subject: PersonLabel | null;
  client: { name: string; publicId: string } | null;
  tenant: { name: string; slug: string } | null;
  /** Perfil do grant, quando houver. */
  profile: string | null;
};

type Entry = Doc<"auditLog">;
export type AuditEntryLabeled = Entry & { labels: AuditLabels };

function memo<K, V>(load: (key: K) => Promise<V>) {
  const cache = new Map<K, Promise<V>>();
  return (key: K) => {
    let hit = cache.get(key);
    if (!hit) {
      hit = load(key);
      cache.set(key, hit);
    }
    return hit;
  };
}

function detailsOf(entry: Entry): Record<string, unknown> {
  const d = entry.details;
  return d && typeof d === "object" ? (d as Record<string, unknown>) : {};
}

/** Acrescenta `labels` a cada evento. Lê usuário, client e tenant uma vez cada. */
export async function labelAuditEntries(
  ctx: QueryCtx,
  entries: Entry[],
): Promise<(Entry & { labels: AuditLabels })[]> {
  const user = memo(async (id: string): Promise<PersonLabel> => {
    const userId = ctx.db.normalizeId("users", id);
    const doc = userId ? await ctx.db.get(userId) : null;
    if (!userId || !doc) return { label: REMOVED_ACCOUNT, email: null };
    const prefs = await ctx.db
      .query("userPrefs")
      .withIndex("by_user_client", (q) => q.eq("userId", userId).eq("clientId", undefined))
      .unique();
    const email = await getPrimaryEmail(ctx, userId);
    const name = prefs?.name?.trim();
    return { label: name || email || REMOVED_ACCOUNT, email };
  });
  const client = memo(async (id: Id<"clients">) => await ctx.db.get(id));
  const tenant = memo(async (id: Id<"tenants">) => await ctx.db.get(id));

  const out: (Entry & { labels: AuditLabels })[] = [];
  for (const entry of entries) {
    const details = detailsOf(entry);
    let actor: AuditLabels["actor"];
    if (entry.actor.type === "user") {
      actor = { kind: "user", ...(await user(entry.actor.userId)) };
    } else if (entry.actor.type === "client") {
      const c = await client(entry.actor.clientId);
      actor = { kind: "client", label: c?.name ?? "App removido", email: null };
    } else {
      actor = { kind: "system", label: "Sistema", email: null };
    }

    let target: AuditLabels["target"] = null;
    if (entry.target.type === "user") {
      target = { type: "user", ...(await user(entry.target.id)) };
    } else if (entry.target.type === "client") {
      const id = ctx.db.normalizeId("clients", entry.target.id);
      const c = id ? await client(id) : null;
      target = { type: "client", label: c?.name ?? "App removido", email: null };
    } else if (entry.target.type === "tenant") {
      const id = ctx.db.normalizeId("tenants", entry.target.id);
      const t = id ? await tenant(id) : null;
      target = { type: "tenant", label: t?.name ?? "Tenant removido", email: null };
    }

    const subjectId = typeof details.userId === "string" ? details.userId : null;
    const subject = subjectId ? await user(subjectId) : null;

    const c = entry.clientId ? await client(entry.clientId) : null;
    const t = entry.tenantId ? await tenant(entry.tenantId) : null;
    out.push({
      ...entry,
      labels: {
        actor,
        target,
        subject,
        client: c ? { name: c.name, publicId: c.clientId } : null,
        tenant: t ? { name: t.name, slug: t.slug } : null,
        profile: typeof details.profile === "string" ? details.profile : null,
      },
    });
  }
  return out;
}
