// OIDC Back-Channel Logout 1.0 (adaptado): quando uma pessoa perde o acesso a um app, o
// GateKey avisa o app na hora (POST `logout_token`), para ele recusar o access token que ainda
// não venceu. O app compara o `gv` do token com o `gv` do aviso (docs/sdk.md, "Corte imediato").
import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import {
  internalAction,
  internalMutation,
  internalQuery,
  type MutationCtx,
} from "./_generated/server";
import { signJwt } from "./keyring/actions";
import { isValidBackchannelLogoutUri } from "./lib/redirectUris";
import { tenantIssuer } from "./oidc/config";
import { generateJti } from "./oidc/tokens";

export const BACKCHANNEL_LOGOUT_EVENT = "http://schemas.openid.net/event/backchannel-logout";
/** Validade do logout_token: o suficiente para o app receber; o `gv` é que vale depois. */
export const LOGOUT_TOKEN_TTL_SECONDS = 120;
/** Espera antes de cada tentativa (1ª imediata, 2ª em 30 s, 3ª em 5 min). */
export const RETRY_DELAYS_MS = [0, 30_000, 5 * 60_000] as const;
export const MAX_ATTEMPTS = RETRY_DELAYS_MS.length;
const REQUEST_TIMEOUT_MS = 10_000;

/**
 * Agenda o aviso de logout da pessoa ao app, se o client tiver `backchannelLogoutUri`.
 * `gv` é a versão do acesso já subida pela mudança que tirou o acesso.
 */
export async function scheduleBackchannelLogout(
  ctx: MutationCtx,
  args: {
    userId: Id<"users">;
    clientId: Id<"clients">;
    gv: number;
    /**
     * `grants_changed`: a pessoa segue com acesso (só trocou perfil/grants). Só vai para clients
     * com `backchannelOnGrantChange`; o token do aviso é o mesmo, e o app o trata como um corte
     * dos tokens antigos (`gv` menor), sem derrubar o refresh.
     */
    reason?: "grants_changed";
  },
): Promise<boolean> {
  const { reason, ...delivery } = args;
  const client = await ctx.db.get("clients", args.clientId);
  if (!client?.backchannelLogoutUri) return false;
  if (reason === "grants_changed" && !client.backchannelOnGrantChange) return false;
  await ctx.scheduler.runAfter(0, internal.backchannel.deliver, { ...delivery, attempt: 1 });
  return true;
}

/** Só `origem + caminho`: a query pode carregar segredo do app e não vai para o audit log. */
function safeTarget(uri: string): string {
  try {
    const u = new URL(uri);
    return `${u.origin}${u.pathname}`;
  } catch {
    return "invalid";
  }
}

export const loadTarget = internalQuery({
  args: { clientId: v.id("clients") },
  handler: async (ctx, { clientId }) => {
    const client = await ctx.db.get("clients", clientId);
    if (!client?.backchannelLogoutUri) return null;
    const tenant = await ctx.db.get("tenants", client.tenantId);
    if (!tenant) return null;
    return {
      uri: client.backchannelLogoutUri,
      publicId: client.clientId,
      tenantId: client.tenantId,
      issuer: tenantIssuer(tenant.slug),
    };
  },
});

export const recordResult = internalMutation({
  args: {
    ok: v.boolean(),
    userId: v.id("users"),
    clientId: v.id("clients"),
    tenantId: v.id("tenants"),
    details: v.any(),
  },
  handler: async (ctx, { ok, userId, clientId, tenantId, details }) => {
    await ctx.db.insert("auditLog", {
      actor: { type: "system" },
      action: ok ? "backchannel.sent" : "backchannel.failed",
      target: { type: "user", id: userId },
      tenantId,
      clientId,
      details,
      at: Date.now(),
    });
  },
});

async function post(
  uri: string,
  logoutToken: string,
): Promise<{ status?: number; error?: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(uri, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        "Cache-Control": "no-store",
      },
      body: new URLSearchParams({ logout_token: logoutToken }).toString(),
      redirect: "manual",
      signal: controller.signal,
    });
    return { status: res.status };
  } catch (err) {
    return { error: err instanceof Error ? err.name : "error" };
  } finally {
    clearTimeout(timer);
  }
}

/** Uma tentativa de entrega; reagenda a próxima se falhar e ainda houver. */
export const deliver = internalAction({
  args: {
    userId: v.id("users"),
    clientId: v.id("clients"),
    gv: v.number(),
    attempt: v.number(),
  },
  handler: async (ctx, { userId, clientId, gv, attempt }) => {
    const target = await ctx.runQuery(internal.backchannel.loadTarget, { clientId });
    if (!target || !isValidBackchannelLogoutUri(target.uri)) return;

    const { token } = await signJwt(ctx, {
      issuer: target.issuer,
      audience: target.publicId,
      subject: userId,
      ttlSeconds: LOGOUT_TOKEN_TTL_SECONDS,
      typ: "logout+jwt",
      payload: { jti: generateJti(), events: { [BACKCHANNEL_LOGOUT_EVENT]: {} }, gv },
    });
    const result = await post(target.uri, token);
    const ok = result.status !== undefined && result.status >= 200 && result.status < 300;
    const final = !ok && attempt >= MAX_ATTEMPTS;
    await ctx.runMutation(internal.backchannel.recordResult, {
      ok,
      userId,
      clientId,
      tenantId: target.tenantId,
      details: {
        attempt,
        gv,
        target: safeTarget(target.uri),
        outcome: ok ? "ok" : "failed",
        ...(ok ? {} : { final }),
      },
    });
    if (!ok && !final) {
      await ctx.scheduler.runAfter(RETRY_DELAYS_MS[attempt]!, internal.backchannel.deliver, {
        userId,
        clientId,
        gv,
        attempt: attempt + 1,
      });
    }
  },
});
