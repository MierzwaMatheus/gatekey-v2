import { v } from "convex/values";
import { components, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import {
  internalMutation,
  internalQuery,
  type MutationCtx,
  type QueryCtx,
} from "../_generated/server";
import { resolveUserClientAccess } from "../access";
import { identityForClient } from "../userPrefs";
import { recordAudit } from "../audit";
import { scheduleBackchannelLogout } from "../backchannel";
import { grantPermissions } from "../lib/grantInput";
import { bumpGrantVersion } from "../lib/grantVersion";
import { resolveSession } from "../lib/session";
import { getPrimaryEmail } from "../lib/userEmails";
import type { TokenUserContext } from "./claims";
import { isOriginAllowed, resolveClientWebOrigins } from "./cors";
import { generateOpaqueToken, hashOpaqueToken } from "./tokens";
import { meetsAppMfa } from "../lib/appMfa";
import { isGoogleAllowed } from "../lib/googleLogin";

export const AUTH_REQUEST_TTL_MS = 10 * 60 * 1000; // 10 min
export const AUTH_CODE_TTL_MS = 60 * 1000; // 60 s

function isMfaBlocked(status: string | undefined): boolean {
  return status !== "verified" && status !== "not_required";
}

export function parseScopes(scopeStr: string): string[] {
  return [...new Set(scopeStr.trim().split(/\s+/).filter(Boolean))];
}

/** Verifica se o usuário está bloqueado globalmente, no tenant ou no client. */
export async function isUserBlocked(
  ctx: Pick<QueryCtx, "db">,
  userId: Id<"users">,
  tenantId?: Id<"tenants">,
  clientId?: Id<"clients">,
): Promise<boolean> {
  const blocks = await ctx.db
    .query("oidcUserBlocks")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .collect();
  for (const b of blocks) {
    if (!b.tenantId && !b.clientId) return true; // bloqueio global
    if (b.clientId && clientId && b.clientId === clientId) return true;
    if (b.tenantId && !b.clientId && tenantId && b.tenantId === tenantId) return true;
  }
  return false;
}

/** Revoga todos os refresh tokens ativos de uma família. */
export async function revokeRefreshFamily(
  ctx: MutationCtx,
  familyId: string,
  reason: string,
): Promise<number> {
  const now = Date.now();
  const rows = await ctx.db
    .query("oidcRefreshTokens")
    .withIndex("by_familyId", (q) => q.eq("familyId", familyId))
    .collect();
  let count = 0;
  for (const row of rows) {
    if (row.status !== "revoked") {
      await ctx.db.patch("oidcRefreshTokens", row._id, {
        status: "revoked",
        revokedAt: now,
        revokedReason: reason,
      });
      count++;
    }
  }
  return count;
}

/** Revoga imediatamente todos os refresh tokens ativos de um usuário (opcionalmente por client). */
export async function revokeUserRefreshTokens(
  ctx: MutationCtx,
  userId: Id<"users">,
  reason: string,
  clientId?: Id<"clients">,
): Promise<number> {
  const now = Date.now();
  const rows = clientId
    ? await ctx.db
        .query("oidcRefreshTokens")
        .withIndex("by_user_client", (q) => q.eq("userId", userId).eq("clientId", clientId))
        .collect()
    : await ctx.db
        .query("oidcRefreshTokens")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .collect();
  let count = 0;
  for (const row of rows) {
    if (row.status !== "revoked") {
      await ctx.db.patch("oidcRefreshTokens", row._id, {
        status: "revoked",
        revokedAt: now,
        revokedReason: reason,
      });
      count++;
    }
  }
  return count;
}

export const isTenantOriginAllowed = internalQuery({
  args: { slug: v.string(), origin: v.string() },
  handler: async (ctx, { slug, origin }) => {
    const tenant = await ctx.db
      .query("tenants")
      .withIndex("by_slug", (q) => q.eq("slug", slug))
      .unique();
    if (!tenant) return false;
    const clients = await ctx.db
      .query("clients")
      .withIndex("by_tenant", (q) => q.eq("tenantId", tenant._id))
      .take(500);
    for (const client of clients) {
      if (client.disabled) continue;
      if (isOriginAllowed(origin, resolveClientWebOrigins(client))) {
        return true;
      }
    }
    return false;
  },
});

export const getTenantAndClient = internalQuery({
  args: { slug: v.string(), clientId: v.string() },
  handler: async (ctx, { slug, clientId }) => {
    const tenant = await ctx.db
      .query("tenants")
      .withIndex("by_slug", (q) => q.eq("slug", slug))
      .unique();
    if (!tenant) return null;
    const client = await ctx.db
      .query("clients")
      .withIndex("by_clientId", (q) => q.eq("clientId", clientId))
      .unique();
    if (!client || client.tenantId !== tenant._id) {
      return { tenant, client: null, session: null };
    }
    const session = resolveSession(tenant.sessionDefaults, client.session);
    return { tenant, client, session };
  },
});

export const createAuthRequest = internalMutation({
  args: {
    requestId: v.string(),
    tenantId: v.id("tenants"),
    tenantSlug: v.string(),
    clientDocId: v.id("clients"),
    clientId: v.string(),
    redirectUri: v.string(),
    scope: v.string(),
    state: v.optional(v.string()),
    nonce: v.optional(v.string()),
    codeChallenge: v.optional(v.string()),
    codeChallengeMethod: v.optional(v.literal("S256")),
    prompt: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    await ctx.db.insert("oidcAuthRequests", {
      ...args,
      status: "pending",
      createdAt: now,
      expiresAt: now + AUTH_REQUEST_TTL_MS,
    });
    return args.requestId;
  },
});

/** Registra um pedido já negado, para a SPA mostrar a tela /erro com o motivo e o botão de volta. */
export const createDeniedAuthRequest = internalMutation({
  args: {
    requestId: v.string(),
    tenantId: v.id("tenants"),
    tenantSlug: v.string(),
    clientDocId: v.id("clients"),
    clientId: v.string(),
    redirectUri: v.string(),
    scope: v.string(),
    state: v.optional(v.string()),
    deniedReason: v.string(),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    await ctx.db.insert("oidcAuthRequests", {
      ...args,
      status: "denied",
      createdAt: now,
      expiresAt: now + AUTH_REQUEST_TTL_MS,
    });
    return args.requestId;
  },
});

/**
 * Valida o cookie de SSO (`tokenHash`) para um pedido de `/authorize`.
 * Retorna `null` se expirado (idle ou max), revogado, bloqueado, sessão Convex Auth morta
 * ou pendente de MFA.
 */
export const validateSsoForAuthorize = internalQuery({
  args: {
    ssoTokenHash: v.string(),
    tenantId: v.id("tenants"),
    clientDocId: v.id("clients"),
    requestedScopes: v.array(v.string()),
  },
  handler: async (ctx, { ssoTokenHash, tenantId, clientDocId, requestedScopes }) => {
    const now = Date.now();
    const sso = await ctx.db
      .query("oidcSsoSessions")
      .withIndex("by_tokenHash", (q) => q.eq("tokenHash", ssoTokenHash))
      .unique();
    if (!sso || sso.revokedAt !== undefined) return null;
    if (now >= sso.idleExpiresAt || now >= sso.absoluteExpiresAt) return null;

    // Sessão no Convex Auth precisa estar viva
    const liveSession = await ctx.runQuery(components.auth.public.getSession, {
      sessionId: sso.sessionId,
    });
    if (liveSession === null) return null;

    // Sessão pendente de MFA (pending ou enroll_required) NUNCA emite code
    const authState = await ctx.db
      .query("authSessionStates")
      .withIndex("by_sessionId", (q) => q.eq("sessionId", sso.sessionId))
      .unique();
    if (isMfaBlocked(authState?.mfaStatus)) return null;

    const client = await ctx.db.get("clients", clientDocId);
    const tenant = await ctx.db.get("tenants", tenantId);
    if (!client || !tenant) return null;
    // Sessão aberta pelo Google só reaproveita em app que aceita Google (#28).
    if (authState?.authMethod === "google" && !isGoogleAllowed(client, tenant)) return null;
    // App que exige MFA (#30) não reaproveita sessão sem código: cai no login interativo.
    if (!meetsAppMfa(client, tenant, authState)) return null;

    // Usuário bloqueado não usa SSO
    if (await isUserBlocked(ctx, sso.userId, tenantId, clientDocId)) return null;

    const consent = await ctx.db
      .query("oidcConsents")
      .withIndex("by_user_client", (q) => q.eq("userId", sso.userId).eq("clientId", clientDocId))
      .unique();
    const grantedSet = new Set(consent?.scopes ?? []);
    const hasConsent = requestedScopes.every((s) => grantedSet.has(s));

    return {
      ssoId: sso._id,
      userId: sso.userId,
      sessionId: sso.sessionId,
      authTime: Math.floor((authState?.createdAt ?? sso.createdAt) / 1000),
      hasConsent,
    };
  },
});

/** Atualiza `lastActiveAt` do SSO e emite um authorization code de uso único (60s). */
export const issueCodeFromSso = internalMutation({
  args: {
    ssoId: v.id("oidcSsoSessions"),
    codeHash: v.string(),
    tenantId: v.id("tenants"),
    clientDocId: v.id("clients"),
    userId: v.id("users"),
    sessionId: v.string(),
    redirectUri: v.string(),
    scope: v.string(),
    nonce: v.optional(v.string()),
    codeChallenge: v.optional(v.string()),
    codeChallengeMethod: v.optional(v.literal("S256")),
    authTime: v.number(),
    ssoIdleSec: v.number(),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    const sso = await ctx.db.get("oidcSsoSessions", args.ssoId);
    if (
      !sso ||
      sso.revokedAt !== undefined ||
      now >= sso.idleExpiresAt ||
      now >= sso.absoluteExpiresAt
    ) {
      return { ok: false as const, status: "sso_expired" as const };
    }

    // Controle de acesso (T7): resolveAccess antes de emitir code via SSO direto
    const access = await resolveUserClientAccess(ctx, args.userId, args.clientDocId);
    if (access.status === "pending") {
      await recordAudit(ctx, {
        actor: { type: "user", userId: args.userId },
        action: "oidc.access_pending",
        target: { type: "client", id: args.clientDocId },
        tenantId: args.tenantId,
        clientId: args.clientDocId,
        details: { via: "sso" },
      });
      return { ok: false as const, status: "pending" as const };
    }
    if (access.status === "denied") {
      await recordAudit(ctx, {
        actor: { type: "user", userId: args.userId },
        action: "oidc.access_denied",
        target: { type: "client", id: args.clientDocId },
        tenantId: args.tenantId,
        clientId: args.clientDocId,
        details: { via: "sso", reason: access.reason },
      });
      return { ok: false as const, status: "denied" as const, reason: access.reason };
    }
    const nextIdle = Math.min(now + args.ssoIdleSec * 1000, sso.absoluteExpiresAt);
    await ctx.db.patch("oidcSsoSessions", sso._id, {
      lastActiveAt: now,
      idleExpiresAt: nextIdle,
    });
    const codeId = await ctx.db.insert("oidcAuthCodes", {
      codeHash: args.codeHash,
      tenantId: args.tenantId,
      clientId: args.clientDocId,
      userId: args.userId,
      sessionId: args.sessionId,
      redirectUri: args.redirectUri,
      scope: args.scope,
      nonce: args.nonce,
      codeChallenge: args.codeChallenge,
      codeChallengeMethod: args.codeChallengeMethod,
      authTime: args.authTime,
      createdAt: now,
      expiresAt: now + AUTH_CODE_TTL_MS,
    });
    await recordAudit(ctx, {
      actor: { type: "user", userId: args.userId },
      action: "oidc.code_issued",
      target: { type: "oidcAuthCode", id: codeId },
      tenantId: args.tenantId,
      clientId: args.clientDocId,
      details: { via: "sso", scope: args.scope },
    });
    return { ok: true as const };
  },
});

/**
 * Consome um authorization code atomicamente (uso único, 60s).
 * Reuso do code é registrado no audit log e revoga refresh tokens da mesma sessão/client.
 */
export const consumeAuthCode = internalMutation({
  args: {
    codeHash: v.string(),
    tenantId: v.id("tenants"),
    clientDocId: v.id("clients"),
    redirectUri: v.string(),
  },
  handler: async (ctx, { codeHash, tenantId, clientDocId, redirectUri }) => {
    const now = Date.now();
    const row = await ctx.db
      .query("oidcAuthCodes")
      .withIndex("by_codeHash", (q) => q.eq("codeHash", codeHash))
      .unique();
    if (!row) return { ok: false as const, error: "invalid_grant" as const };

    if (row.usedAt !== undefined) {
      // RFC 6749 §4.1.2: reuso de authorization code revoga tokens derivados
      await revokeUserRefreshTokens(ctx, row.userId, "code_reused", row.clientId);
      await recordAudit(ctx, {
        actor: { type: "client", clientId: clientDocId },
        action: "oidc.code_reused",
        target: { type: "oidcAuthCode", id: row._id },
        tenantId: row.tenantId,
        clientId: row.clientId,
        details: { userId: row.userId },
      });
      return { ok: false as const, error: "code_reused" as const };
    }

    if (
      row.tenantId !== tenantId ||
      row.clientId !== clientDocId ||
      row.redirectUri !== redirectUri ||
      now >= row.expiresAt
    ) {
      return { ok: false as const, error: "invalid_grant" as const };
    }

    // Marca como usado antes de emitir tokens (garante uso único mesmo sob erro posterior)
    await ctx.db.patch("oidcAuthCodes", row._id, { usedAt: now });

    // Sessão no Convex Auth precisa estar viva
    const liveSession = await ctx.runQuery(components.auth.public.getSession, {
      sessionId: row.sessionId,
    });
    if (liveSession === null) {
      return { ok: false as const, error: "invalid_grant" as const };
    }

    // Checa bloqueio e MFA
    if (await isUserBlocked(ctx, row.userId, tenantId, clientDocId)) {
      return { ok: false as const, error: "user_blocked" as const };
    }
    const authState = await ctx.db
      .query("authSessionStates")
      .withIndex("by_sessionId", (q) => q.eq("sessionId", row.sessionId))
      .unique();
    if (isMfaBlocked(authState?.mfaStatus)) {
      return { ok: false as const, error: "mfa_required" as const };
    }

    // Revalida acesso (T7) no /token com authorization_code
    const access = await resolveUserClientAccess(ctx, row.userId, clientDocId);
    if (access.status !== "allowed") {
      await revokeUserClientRefreshTokens(ctx, {
        userId: row.userId,
        tenantId,
        clientId: clientDocId,
        reason: "access_denied",
      });
      return { ok: false as const, error: "access_denied" as const };
    }

    return {
      ok: true as const,
      userId: row.userId,
      sessionId: row.sessionId,
      scope: row.scope,
      nonce: row.nonce,
      codeChallenge: row.codeChallenge,
      codeChallengeMethod: row.codeChallengeMethod,
      authTime: row.authTime,
    };
  },
});

/** Cria o refresh token inicial de uma família após troca de authorization_code. */
export const createRefreshToken = internalMutation({
  args: {
    tokenHash: v.string(),
    familyId: v.string(),
    tenantId: v.id("tenants"),
    clientDocId: v.id("clients"),
    userId: v.id("users"),
    sessionId: v.string(),
    scope: v.string(),
    nonce: v.optional(v.string()),
    refreshIdleSec: v.number(),
    refreshMaxSec: v.number(),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    const absoluteExpiresAt = now + args.refreshMaxSec * 1000;
    const idleExpiresAt = Math.min(now + args.refreshIdleSec * 1000, absoluteExpiresAt);
    const id = await ctx.db.insert("oidcRefreshTokens", {
      tokenHash: args.tokenHash,
      familyId: args.familyId,
      tenantId: args.tenantId,
      clientId: args.clientDocId,
      userId: args.userId,
      sessionId: args.sessionId,
      scope: args.scope,
      nonce: args.nonce,
      status: "active",
      createdAt: now,
      idleExpiresAt,
      absoluteExpiresAt,
    });
    await recordAudit(ctx, {
      actor: { type: "user", userId: args.userId },
      action: "oidc.token_issued",
      target: { type: "oidcRefreshToken", id },
      tenantId: args.tenantId,
      clientId: args.clientDocId,
      details: { grantType: "authorization_code", familyId: args.familyId, scope: args.scope },
    });
    return id;
  },
});

/**
 * Rotaciona um refresh token de uso único.
 * - Se o token já foi rotacionado (ou revogado por reuso): revoga TODA a família e grava
 *   `oidc.refresh_reuse_detected` no audit log.
 * - Verifica idle, máximo absoluto, bloqueio de usuário, client ativo e MFA.
 */
export const rotateRefreshToken = internalMutation({
  args: {
    oldTokenHash: v.string(),
    newTokenHash: v.string(),
    tenantId: v.id("tenants"),
    clientDocId: v.id("clients"),
    refreshIdleSec: v.number(),
  },
  handler: async (ctx, { oldTokenHash, newTokenHash, tenantId, clientDocId, refreshIdleSec }) => {
    const now = Date.now();
    const existing = await ctx.db
      .query("oidcRefreshTokens")
      .withIndex("by_tokenHash", (q) => q.eq("tokenHash", oldTokenHash))
      .unique();
    if (!existing || existing.tenantId !== tenantId || existing.clientId !== clientDocId) {
      return { ok: false as const, error: "invalid_grant" as const };
    }

    if (
      existing.status === "rotated" ||
      (existing.status === "revoked" && existing.revokedReason === "reuse_detected")
    ) {
      const revokedCount = await revokeRefreshFamily(ctx, existing.familyId, "reuse_detected");
      await recordAudit(ctx, {
        actor: { type: "client", clientId: clientDocId },
        action: "oidc.refresh_reuse_detected",
        target: { type: "oidcRefreshFamily", id: existing.familyId },
        tenantId: existing.tenantId,
        clientId: existing.clientId,
        details: { userId: existing.userId, revokedCount },
      });
      return { ok: false as const, error: "reuse_detected" as const };
    }

    if (
      existing.status === "revoked" ||
      now >= existing.idleExpiresAt ||
      now >= existing.absoluteExpiresAt
    ) {
      return { ok: false as const, error: "invalid_grant" as const };
    }

    // Sessão no Convex Auth precisa estar viva; se encerrada, revoga a família inteira
    const liveSession = await ctx.runQuery(components.auth.public.getSession, {
      sessionId: existing.sessionId,
    });
    if (liveSession === null) {
      await revokeRefreshFamily(ctx, existing.familyId, "session_ended");
      await recordAudit(ctx, {
        actor: { type: "system" },
        action: "oidc.token_revoked",
        target: { type: "oidcRefreshFamily", id: existing.familyId },
        tenantId: existing.tenantId,
        clientId: existing.clientId,
        details: { userId: existing.userId, reason: "session_ended" },
      });
      return { ok: false as const, error: "invalid_grant" as const };
    }

    // App que passou a exigir MFA (#30): sessão sem código não renova; o app manda ao login.
    const [refreshClient, refreshTenant, refreshState] = await Promise.all([
      ctx.db.get("clients", clientDocId),
      ctx.db.get("tenants", tenantId),
      ctx.db
        .query("authSessionStates")
        .withIndex("by_sessionId", (q) => q.eq("sessionId", existing.sessionId))
        .unique(),
    ]);
    if (
      refreshClient &&
      refreshTenant &&
      !meetsAppMfa(refreshClient, refreshTenant, refreshState)
    ) {
      return { ok: false as const, error: "invalid_grant" as const };
    }

    if (await isUserBlocked(ctx, existing.userId, tenantId, clientDocId)) {
      await revokeRefreshFamily(ctx, existing.familyId, "user_blocked");
      await recordAudit(ctx, {
        actor: { type: "system" },
        action: "oidc.token_revoked",
        target: { type: "oidcRefreshFamily", id: existing.familyId },
        tenantId: existing.tenantId,
        clientId: existing.clientId,
        details: { userId: existing.userId, reason: "user_blocked" },
      });
      return { ok: false as const, error: "invalid_grant" as const };
    }

    const authState = await ctx.db
      .query("authSessionStates")
      .withIndex("by_sessionId", (q) => q.eq("sessionId", existing.sessionId))
      .unique();
    if (isMfaBlocked(authState?.mfaStatus)) {
      return { ok: false as const, error: "invalid_grant" as const };
    }

    // Revalida acesso (T7) no /token com refresh_token: sem acesso, revoga a família inteira
    const access = await resolveUserClientAccess(ctx, existing.userId, clientDocId);
    if (access.status !== "allowed") {
      await revokeRefreshFamily(ctx, existing.familyId, "access_denied");
      await recordAudit(ctx, {
        actor: { type: "system" },
        action: "oidc.token_revoked",
        target: { type: "oidcRefreshFamily", id: existing.familyId },
        tenantId: existing.tenantId,
        clientId: existing.clientId,
        details: { userId: existing.userId, reason: "access_denied" },
      });
      return { ok: false as const, error: "invalid_grant" as const };
    }

    await ctx.db.patch("oidcRefreshTokens", existing._id, {
      status: "rotated",
      rotatedAt: now,
    });

    const nextIdle = Math.min(now + refreshIdleSec * 1000, existing.absoluteExpiresAt);
    const nextId = await ctx.db.insert("oidcRefreshTokens", {
      tokenHash: newTokenHash,
      familyId: existing.familyId,
      tenantId: existing.tenantId,
      clientId: existing.clientId,
      userId: existing.userId,
      sessionId: existing.sessionId,
      scope: existing.scope,
      nonce: existing.nonce,
      status: "active",
      createdAt: now,
      idleExpiresAt: nextIdle,
      absoluteExpiresAt: existing.absoluteExpiresAt,
    });

    await recordAudit(ctx, {
      actor: { type: "user", userId: existing.userId },
      action: "oidc.token_refreshed",
      target: { type: "oidcRefreshToken", id: nextId },
      tenantId: existing.tenantId,
      clientId: existing.clientId,
      details: { familyId: existing.familyId },
    });

    return {
      ok: true as const,
      userId: existing.userId,
      sessionId: existing.sessionId,
      scope: existing.scope,
      nonce: existing.nonce,
    };
  },
});

/** Revoga um refresh token (e toda sua família) — RFC 7009. */
export const revokeRefreshTokenByHash = internalMutation({
  args: {
    tokenHash: v.string(),
    tenantId: v.id("tenants"),
    clientDocId: v.optional(v.id("clients")),
  },
  handler: async (ctx, { tokenHash, tenantId, clientDocId }) => {
    const row = await ctx.db
      .query("oidcRefreshTokens")
      .withIndex("by_tokenHash", (q) => q.eq("tokenHash", tokenHash))
      .unique();
    if (!row || row.tenantId !== tenantId) return false;
    if (clientDocId && row.clientId !== clientDocId) return false;

    const revokedCount = await revokeRefreshFamily(ctx, row.familyId, "revoked_by_client");
    await recordAudit(ctx, {
      actor: clientDocId
        ? { type: "client", clientId: clientDocId }
        : { type: "user", userId: row.userId },
      action: "oidc.token_revoked",
      target: { type: "oidcRefreshFamily", id: row.familyId },
      tenantId: row.tenantId,
      clientId: row.clientId,
      details: { userId: row.userId, revokedCount },
    });
    return true;
  },
});

/** Encerra sessão SSO (por cookie) e revoga refresh tokens daquela sessão. */
export const logoutSession = internalMutation({
  args: {
    ssoTokenHash: v.optional(v.string()),
    tenantId: v.id("tenants"),
    clientDocId: v.optional(v.id("clients")),
    hintUserId: v.optional(v.id("users")),
  },
  handler: async (ctx, { ssoTokenHash, tenantId, clientDocId, hintUserId }) => {
    const now = Date.now();
    let userId: Id<"users"> | undefined = hintUserId;

    if (ssoTokenHash) {
      const sso = await ctx.db
        .query("oidcSsoSessions")
        .withIndex("by_tokenHash", (q) => q.eq("tokenHash", ssoTokenHash))
        .unique();
      if (sso) {
        userId = sso.userId;
        if (sso.revokedAt === undefined) {
          await ctx.db.patch("oidcSsoSessions", sso._id, { revokedAt: now });
        }
        const tokens = await ctx.db
          .query("oidcRefreshTokens")
          .withIndex("by_sessionId", (q) => q.eq("sessionId", sso.sessionId))
          .collect();
        for (const t of tokens) {
          if (t.status !== "revoked") {
            await ctx.db.patch("oidcRefreshTokens", t._id, {
              status: "revoked",
              revokedAt: now,
              revokedReason: "logout",
            });
          }
        }
      }
    } else if (hintUserId && clientDocId) {
      await revokeUserRefreshTokens(ctx, hintUserId, "logout", clientDocId);
    }

    if (userId) {
      await recordAudit(ctx, {
        actor: { type: "user", userId },
        action: "oidc.logout",
        target: { type: "user", id: userId },
        tenantId,
        clientId: clientDocId,
      });
    }
    return null;
  },
});

/** Carrega dados do usuário, grants resolvidos, gv e perfil para emissão do access/id token. */
/** Contexto do usuário no client para montar as claims (`oidc/claims.ts`). */
async function loadUserTokenContext(
  ctx: QueryCtx,
  userId: Id<"users">,
  clientDocId: Id<"clients">,
): Promise<TokenUserContext> {
  const email = await getPrimaryEmail(ctx, userId);
  const profileRow = await ctx.db
    .query("userProfiles")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .unique();
  const gvRow = await ctx.db
    .query("grantVersions")
    .withIndex("by_user_client", (q) => q.eq("userId", userId).eq("clientId", clientDocId))
    .unique();
  const rawGrants = await ctx.db
    .query("grants")
    .withIndex("by_user_client", (q) => q.eq("userId", userId).eq("clientId", clientDocId))
    .collect();

  const grants = await Promise.all(
    rawGrants.map(async (g) => {
      const dimensions = await Promise.all(
        g.dimensions.map(async (d) => {
          const entity = await ctx.db.get("entities", d.entityId);
          return {
            dimension: d.dimension,
            entityId: d.entityId as string,
            externalId: entity?.externalId,
            entityType: entity?.type,
            name: entity?.name,
          };
        }),
      );
      return {
        profile: g.profile,
        permissions: grantPermissions(g),
        dimensions,
      };
    }),
  );

  return {
    email,
    metadata: (profileRow?.metadata as Record<string, unknown> | undefined) ?? null,
    prefs: await identityForClient(ctx, userId, clientDocId),
    gv: gvRow?.gv ?? 0,
    grants,
  };
}

export const getUserTokenContext = internalQuery({
  args: { userId: v.id("users"), clientDocId: v.id("clients") },
  handler: async (ctx, { userId, clientDocId }) =>
    await loadUserTokenContext(ctx, userId, clientDocId),
});

/** Dados para `/userinfo`: `null` se o usuário não existe ou está bloqueado. */
export const getUserInfoContext = internalQuery({
  args: {
    userId: v.id("users"),
    tenantId: v.id("tenants"),
    clientDocId: v.id("clients"),
  },
  handler: async (ctx, { userId, tenantId, clientDocId }) => {
    if (await isUserBlocked(ctx, userId, tenantId, clientDocId)) return null;
    const user = await ctx.db.get("users", userId);
    if (!user) return null;
    return {
      sub: userId as string,
      user: await loadUserTokenContext(ctx, userId, clientDocId),
    };
  },
});

/** Bloqueia usuário (global, tenant ou client) e revoga refresh tokens na hora (#11). */
export const blockUser = internalMutation({
  args: {
    userId: v.id("users"),
    tenantId: v.optional(v.id("tenants")),
    clientId: v.optional(v.id("clients")),
    reason: v.optional(v.string()),
  },
  handler: async (ctx, { userId, tenantId, clientId, reason }) => {
    const now = Date.now();
    const blockId = await ctx.db.insert("oidcUserBlocks", {
      userId,
      tenantId,
      clientId,
      reason,
      blockedAt: now,
    });
    const revokedTokens = await revokeUserRefreshTokens(
      ctx,
      userId,
      reason ?? "user_blocked",
      clientId,
    );
    // O bloqueio corta o acesso nos apps afetados: sobe o gv de cada um e avisa o app na hora.
    const versions = await ctx.db
      .query("grantVersions")
      .withIndex("by_user_client", (q) => q.eq("userId", userId))
      .collect();
    for (const row of versions) {
      if (clientId && row.clientId !== clientId) continue;
      if (!clientId && tenantId) {
        const client = await ctx.db.get("clients", row.clientId);
        if (client?.tenantId !== tenantId) continue;
      }
      const gv = await bumpGrantVersion(ctx, userId, row.clientId);
      await scheduleBackchannelLogout(ctx, { userId, clientId: row.clientId, gv });
    }
    await recordAudit(ctx, {
      actor: { type: "system" },
      action: "oidc.user_blocked",
      target: { type: "user", id: userId },
      tenantId,
      clientId,
      details: { blockId, reason, revokedTokens },
    });
    return { blockId, revokedTokens };
  },
});

/**
 * Revoga imediatamente refresh tokens ativos do usuário no client e grava no audit log
 * apenas quando havia tokens ativos (usado ao revogar último grant ou acesso).
 */
export async function revokeUserClientRefreshTokens(
  ctx: MutationCtx,
  args: {
    userId: Id<"users">;
    tenantId: Id<"tenants">;
    clientId: Id<"clients">;
    reason: string;
  },
): Promise<number> {
  const revokedTokens = await revokeUserRefreshTokens(ctx, args.userId, args.reason, args.clientId);
  if (revokedTokens > 0) {
    await recordAudit(ctx, {
      actor: { type: "system" },
      action: "oidc.token_revoked",
      target: { type: "user", id: args.userId },
      tenantId: args.tenantId,
      clientId: args.clientId,
      details: { reason: args.reason, revokedTokens },
    });
  }
  return revokedTokens;
}

/** Revoga imediatamente refresh tokens de um usuário num client (ex.: ao revogar grant). */
export const revokeUserClientTokens = internalMutation({
  args: {
    userId: v.id("users"),
    tenantId: v.id("tenants"),
    clientId: v.id("clients"),
    reason: v.optional(v.string()),
  },
  handler: async (ctx, { userId, tenantId, clientId, reason }) => {
    const revokedTokens = await revokeUserRefreshTokens(
      ctx,
      userId,
      reason ?? "grant_revoked",
      clientId,
    );
    await recordAudit(ctx, {
      actor: { type: "system" },
      action: "oidc.token_revoked",
      target: { type: "user", id: userId },
      tenantId,
      clientId,
      details: { reason: reason ?? "grant_revoked", revokedTokens },
    });
    return revokedTokens;
  },
});

const OIDC_PURGE_BATCH = 500;

/**
 * Apaga em lotes `oidcAuthRequests`, `oidcAuthCodes` e `oidcRefreshTokens` vencidos.
 * Se algum lote encher, reagenda a si mesma para drenar o restante.
 */
export const purgeExpired = internalMutation({
  args: { batchSize: v.optional(v.number()) },
  handler: async (ctx, { batchSize }) => {
    const size = batchSize ?? OIDC_PURGE_BATCH;
    const now = Date.now();

    const expiredRequests = await ctx.db
      .query("oidcAuthRequests")
      .withIndex("by_expiresAt", (q) => q.lt("expiresAt", now))
      .take(size);
    for (const row of expiredRequests) await ctx.db.delete("oidcAuthRequests", row._id);

    const expiredCodes = await ctx.db
      .query("oidcAuthCodes")
      .withIndex("by_expiresAt", (q) => q.lt("expiresAt", now))
      .take(size);
    for (const row of expiredCodes) await ctx.db.delete("oidcAuthCodes", row._id);

    const expiredTokens = await ctx.db
      .query("oidcRefreshTokens")
      .withIndex("by_absoluteExpiresAt", (q) => q.lt("absoluteExpiresAt", now))
      .take(size);
    for (const row of expiredTokens) await ctx.db.delete("oidcRefreshTokens", row._id);

    const expiredHandoffs = await ctx.db
      .query("oidcSessionHandoffs")
      .withIndex("by_expiresAt", (q) => q.lt("expiresAt", now))
      .take(size);
    for (const row of expiredHandoffs) await ctx.db.delete("oidcSessionHandoffs", row._id);

    if (
      expiredRequests.length === size ||
      expiredCodes.length === size ||
      expiredTokens.length === size ||
      expiredHandoffs.length === size
    ) {
      await ctx.scheduler.runAfter(0, internal.oidc.store.purgeExpired, { batchSize });
    }

    return {
      authRequests: expiredRequests.length,
      authCodes: expiredCodes.length,
      refreshTokens: expiredTokens.length,
    };
  },
});

/**
 * Consome um `handoffCode` de uso único (60s) em `POST /t/<slug>/session`,
 * vinculando ao tenant do slug, emitindo o `ssoToken` no servidor e devolvendo
 * o `redirectUrl` registrado no backend.
 */
export const consumeSessionHandoff = internalMutation({
  args: { slug: v.string(), codeHash: v.string(), browserBindingHash: v.string() },
  handler: async (ctx, { slug, codeHash, browserBindingHash }) => {
    const tenant = await ctx.db
      .query("tenants")
      .withIndex("by_slug", (q) => q.eq("slug", slug))
      .unique();
    if (!tenant) return { status: "tenant_not_found" as const };

    const now = Date.now();
    const handoff = await ctx.db
      .query("oidcSessionHandoffs")
      .withIndex("by_codeHash", (q) => q.eq("codeHash", codeHash))
      .unique();
    if (!handoff) return { status: "invalid_code" as const };
    if (handoff.tenantId !== tenant._id) return { status: "wrong_tenant" as const };
    if (handoff.usedAt !== undefined) return { status: "already_used" as const };
    if (now >= handoff.expiresAt) return { status: "expired" as const };
    if (!handoff.browserBindingHash || handoff.browserBindingHash !== browserBindingHash) {
      return { status: "invalid_binding" as const };
    }

    const sso = await ctx.db.get("oidcSsoSessions", handoff.ssoSessionId);
    if (
      !sso ||
      sso.revokedAt !== undefined ||
      now >= sso.idleExpiresAt ||
      now >= sso.absoluteExpiresAt
    ) {
      return { status: "invalid_sso" as const };
    }

    await ctx.db.patch("oidcSessionHandoffs", handoff._id, { usedAt: now });

    const ssoToken = generateOpaqueToken(32);
    const ssoTokenHash = await hashOpaqueToken(ssoToken);
    await ctx.db.patch("oidcSsoSessions", sso._id, {
      tokenHash: ssoTokenHash,
      lastActiveAt: now,
    });

    const maxAge = Math.max(0, Math.floor((sso.idleExpiresAt - now) / 1000));
    return {
      status: "ok" as const,
      tenantSlug: tenant.slug,
      ssoToken,
      redirectUrl: handoff.redirectUrl,
      maxAge,
    };
  },
});

/**
 * Revoga refresh tokens e sessões SSO vinculados a uma lista de `sessionId` do Convex Auth.
 */
export async function revokeOidcBySessionIds(
  ctx: MutationCtx,
  sessionIds: readonly string[],
  reason: string,
): Promise<void> {
  const now = Date.now();
  for (const sessionId of sessionIds) {
    const refreshTokens = await ctx.db
      .query("oidcRefreshTokens")
      .withIndex("by_sessionId", (q) => q.eq("sessionId", sessionId))
      .collect();
    for (const rt of refreshTokens) {
      if (rt.status !== "revoked") {
        await ctx.db.patch("oidcRefreshTokens", rt._id, {
          status: "revoked",
          revokedAt: now,
          revokedReason: reason,
        });
      }
    }

    const ssoSessions = await ctx.db
      .query("oidcSsoSessions")
      .withIndex("by_sessionId", (q) => q.eq("sessionId", sessionId))
      .collect();
    for (const sso of ssoSessions) {
      if (sso.revokedAt === undefined) {
        await ctx.db.patch("oidcSsoSessions", sso._id, { revokedAt: now });
      }
    }
  }
}
