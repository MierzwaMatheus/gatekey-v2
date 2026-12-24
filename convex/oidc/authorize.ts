import { v } from "convex/values";
import { mutation, query, type MutationCtx } from "../_generated/server";
import { resolveUserClientAccess } from "../access";
import { recordAudit } from "../audit";
import { getAuthSession, getVerifiedAuthUserId } from "../authSession";
import { fail } from "../lib/errors";
import { getSpaBaseUrl } from "./config";
import { appDisplayName, buildDeniedReturnUrl } from "./denial";
import { AUTH_CODE_TTL_MS, isUserBlocked, parseScopes } from "./store";
import { generateOpaqueToken, hashOpaqueToken } from "./tokens";
import { isGoogleAllowed } from "../lib/googleLogin";
import { meetsAppMfa } from "../lib/appMfa";

function buildRedirectWithParams(
  redirectUri: string,
  params: Record<string, string | undefined>,
): string {
  const url = new URL(redirectUri);
  for (const [k, val] of Object.entries(params)) {
    if (val !== undefined) url.searchParams.set(k, val);
  }
  return url.toString();
}

type BrandingInput = {
  displayName?: string;
  logoUrl?: string;
  primaryColor?: string;
};

function resolveEffectiveBranding(
  tenant: { name: string; branding?: BrandingInput },
  client?: { branding?: BrandingInput },
) {
  const displayName = client?.branding?.displayName ?? tenant.branding?.displayName;
  const logoSrc = client?.branding?.logoUrl ?? tenant.branding?.logoUrl;
  const color = client?.branding?.primaryColor ?? tenant.branding?.primaryColor;

  if (!displayName && !logoSrc && !color) {
    return undefined;
  }

  return {
    name: displayName ?? tenant.name,
    ...(logoSrc ? { logoSrc } : {}),
    ...(color ? { color } : {}),
    isCustomBrand: true as const,
  };
}

/**
 * Consulta pública de branding de um tenant pelo slug (para telas `/t/<slug>/acesso-pendente` e `/login`).
 */
export const getPublicTenantBranding = query({
  args: { slug: v.string() },
  handler: async (ctx, { slug }) => {
    const tenant = await ctx.db
      .query("tenants")
      .withIndex("by_slug", (q) => q.eq("slug", slug))
      .unique();
    if (!tenant) return null;

    return {
      slug: tenant.slug,
      name: tenant.name,
      branding: resolveEffectiveBranding(tenant),
    };
  },
});

/**
 * Consulta segura para a SPA (`/login`, `/consent`) exibir detalhes do pedido OIDC.
 */
export const getAuthRequest = query({
  args: { requestId: v.string() },
  handler: async (ctx, { requestId }) => {
    const req = await ctx.db
      .query("oidcAuthRequests")
      .withIndex("by_requestId", (q) => q.eq("requestId", requestId))
      .unique();
    if (!req || req.status !== "pending" || Date.now() >= req.expiresAt) {
      return null;
    }

    const tenant = await ctx.db.get("tenants", req.tenantId);
    const client = await ctx.db.get("clients", req.clientDocId);
    if (!tenant || !client || client.disabled) return null;

    const session = await getAuthSession(ctx);
    const scopes = parseScopes(req.scope);
    let consentGranted = false;
    if (session && !session.mfaPending) {
      const consent = await ctx.db
        .query("oidcConsents")
        .withIndex("by_user_client", (q) =>
          q.eq("userId", session.userId).eq("clientId", req.clientDocId),
        )
        .unique();
      const grantedSet = new Set(consent?.scopes ?? []);
      consentGranted = scopes.every((s) => grantedSet.has(s));
    }

    const googleEnabled = isGoogleAllowed(client, tenant);
    // Sessão aberta pelo Google não vale num app que não aceita Google (#28): pede novo login.
    const googleSessionRejected = session?.authMethod === "google" && !googleEnabled;
    const requiresReauth =
      googleSessionRejected ||
      (req.prompt === "login" && (!session || session.authenticatedAt < req.createdAt));

    return {
      requestId: req.requestId,
      tenantSlug: tenant.slug,
      tenantName: tenant.name,
      clientId: client.clientId,
      clientName: client.name,
      clientLogoUrl: client.branding?.logoUrl,
      branding: resolveEffectiveBranding(tenant, client),
      signupMode: client.signupMode,
      loginPage: client.loginPage,
      googleEnabled,
      scopes,
      prompt: req.prompt,
      requiresReauth,
      isAuthenticated: session !== null && !session.mfaPending,
      mfaPending: session?.mfaPending ?? false,
      // App que exige MFA (#30) e sessão que ainda não cumpre: a SPA leva ao cadastro do MFA.
      appMfaRequired:
        session !== null && !session.mfaPending && !meetsAppMfa(client, tenant, session),
      consentGranted,
    };
  },
});

/**
 * Chamada pela SPA (`/login` ou `/consent`) após o login/MFA/consentimento para concluir
 * o fluxo `/authorize`, registrar a sessão SSO na central e obter a URL de retorno com o `code`.
 *
 * Nunca emite `code` se a sessão estiver pendente de MFA (`getVerifiedAuthUserId` retorna `null`).
 */
export const completeAuthorization = mutation({
  args: {
    requestId: v.string(),
    approveConsent: v.optional(v.boolean()),
    browserBinding: v.optional(v.string()),
  },
  handler: async (ctx, { requestId, approveConsent, browserBinding }) => {
    const session = await getAuthSession(ctx);
    if (!session) {
      fail("UNAUTHENTICATED", "É preciso entrar na conta antes de autorizar o aplicativo.");
    }
    const verifiedUserId = await getVerifiedAuthUserId(ctx);
    if (!verifiedUserId) {
      fail("MFA_REQUIRED", "Conclua a verificação em duas etapas (MFA) antes de continuar.");
    }

    const now = Date.now();
    const req = await ctx.db
      .query("oidcAuthRequests")
      .withIndex("by_requestId", (q) => q.eq("requestId", requestId))
      .unique();
    if (!req || req.status !== "pending" || now >= req.expiresAt) {
      fail("INVALID_AUTH_REQUEST", "Solicitação de autorização inválida ou expirada.");
    }

    if (req.prompt === "login" && session.authenticatedAt < req.createdAt) {
      fail("LOGIN_REQUIRED", "É preciso entrar novamente na conta para continuar.");
    }

    const tenant = await ctx.db.get("tenants", req.tenantId);
    const client = await ctx.db.get("clients", req.clientDocId);
    if (!tenant || !client || client.disabled) {
      fail("CLIENT_DISABLED", "Aplicativo indisponível.");
    }

    if (session.authMethod === "google" && !isGoogleAllowed(client, tenant)) {
      fail(
        "GOOGLE_LOGIN_NOT_ALLOWED",
        "Este aplicativo não aceita login com Google. Entre com senha ou passkey.",
      );
    }

    if (!meetsAppMfa(client, tenant, session)) {
      fail("APP_MFA_REQUIRED", "Este aplicativo exige a verificação em duas etapas.");
    }

    const appName = appDisplayName(client);
    const deny = async (reason: string) => {
      await ctx.db.patch("oidcAuthRequests", req._id, { status: "denied", deniedReason: reason });
      await recordAudit(ctx, {
        actor: { type: "user", userId: verifiedUserId },
        action: "oidc.access_denied",
        target: { type: "oidcAuthRequest", id: req._id },
        tenantId: tenant._id,
        clientId: client._id,
        details: { reason },
      });
      return {
        status: "denied" as const,
        reason,
        redirectUrl: buildDeniedReturnUrl(req.redirectUri, req.state, reason, appName),
      };
    };

    if (await isUserBlocked(ctx, verifiedUserId, tenant._id, client._id)) {
      return await deny("USER_BLOCKED");
    }

    // Controle de acesso (T7): resolveAccess antes de emitir qualquer code
    const access = await resolveUserClientAccess(ctx, verifiedUserId, client._id);
    if (access.status === "pending") {
      await ctx.db.patch("oidcAuthRequests", req._id, { status: "denied" });
      await recordAudit(ctx, {
        actor: { type: "user", userId: verifiedUserId },
        action: "oidc.access_pending",
        target: { type: "oidcAuthRequest", id: req._id },
        tenantId: tenant._id,
        clientId: client._id,
      });
      return {
        status: "pending" as const,
        redirectUrl: `${getSpaBaseUrl()}/t/${encodeURIComponent(tenant.slug)}/acesso-pendente`,
      };
    }
    if (access.status === "denied") {
      return await deny(access.reason);
    }

    const requestedScopes = parseScopes(req.scope);
    const existingConsent = await ctx.db
      .query("oidcConsents")
      .withIndex("by_user_client", (q) => q.eq("userId", verifiedUserId).eq("clientId", client._id))
      .unique();
    const grantedSet = new Set(existingConsent?.scopes ?? []);
    const alreadyConsented =
      req.prompt !== "consent" && requestedScopes.every((s) => grantedSet.has(s));

    if (!alreadyConsented && !approveConsent) {
      return { status: "consent_required" as const, requestId };
    }

    if (approveConsent) {
      const mergedScopes = [...new Set([...grantedSet, ...requestedScopes])].sort();
      if (existingConsent) {
        await ctx.db.patch("oidcConsents", existingConsent._id, {
          scopes: mergedScopes,
          updatedAt: now,
        });
      } else {
        await ctx.db.insert("oidcConsents", {
          tenantId: tenant._id,
          clientId: client._id,
          userId: verifiedUserId,
          scopes: mergedScopes,
          grantedAt: now,
          updatedAt: now,
        });
      }
    }

    // Cria ou renova a sessão SSO na central (padrão 7d idle / 30d máximo)
    const { ssoIdleSec, ssoMaxSec } = tenant.sessionDefaults;
    const placeholderHash = await hashOpaqueToken(generateOpaqueToken(32));
    // O mesmo login pode ter várias: revogada ou vencida, a sessão SSO dá lugar a uma nova.
    // Só a mais recente pode estar valendo.
    const existingSso = await ctx.db
      .query("oidcSsoSessions")
      .withIndex("by_sessionId", (q) => q.eq("sessionId", session.sessionId))
      .order("desc")
      .first();

    let ssoSessionId: typeof existingSso extends null
      ? never
      : NonNullable<typeof existingSso>["_id"];
    if (existingSso && existingSso.revokedAt === undefined && now < existingSso.absoluteExpiresAt) {
      const nextIdle = Math.min(now + ssoIdleSec * 1000, existingSso.absoluteExpiresAt);
      await ctx.db.patch("oidcSsoSessions", existingSso._id, {
        lastActiveAt: now,
        idleExpiresAt: nextIdle,
      });
      ssoSessionId = existingSso._id;
    } else {
      const absoluteExpiresAt = now + ssoMaxSec * 1000;
      const idleExpiresAt = Math.min(now + ssoIdleSec * 1000, absoluteExpiresAt);
      ssoSessionId = await ctx.db.insert("oidcSsoSessions", {
        tokenHash: placeholderHash,
        sessionId: session.sessionId,
        userId: verifiedUserId,
        createdAt: now,
        lastActiveAt: now,
        idleExpiresAt,
        absoluteExpiresAt,
      });
    }

    // Emite authorization code de uso único (60s)
    const code = generateOpaqueToken(32);
    const codeHash = await hashOpaqueToken(code);
    const codeId = await ctx.db.insert("oidcAuthCodes", {
      codeHash,
      tenantId: tenant._id,
      clientId: client._id,
      userId: verifiedUserId,
      sessionId: session.sessionId,
      redirectUri: req.redirectUri,
      scope: req.scope,
      nonce: req.nonce,
      codeChallenge: req.codeChallenge,
      codeChallengeMethod: req.codeChallengeMethod,
      authTime: Math.floor(session.authenticatedAt / 1000),
      createdAt: now,
      expiresAt: now + AUTH_CODE_TTL_MS,
    });

    await ctx.db.patch("oidcAuthRequests", req._id, { status: "completed" });

    await recordAudit(ctx, {
      actor: { type: "user", userId: verifiedUserId },
      action: "oidc.code_issued",
      target: { type: "oidcAuthCode", id: codeId },
      tenantId: tenant._id,
      clientId: client._id,
      details: { via: "spa", scope: req.scope },
    });

    const redirectUrl = buildRedirectWithParams(req.redirectUri, {
      code,
      state: req.state,
    });

    // Emite handoffCode de uso único (60s) para troca por cookie HttpOnly em POST /t/<slug>/session
    const handoffCode = generateOpaqueToken(32);
    const handoffCodeHash = await hashOpaqueToken(handoffCode);
    const normalizedBinding = browserBinding?.trim();
    const browserBindingHash = normalizedBinding
      ? await hashOpaqueToken(normalizedBinding)
      : undefined;
    await ctx.db.insert("oidcSessionHandoffs", {
      codeHash: handoffCodeHash,
      ...(browserBindingHash ? { browserBindingHash } : {}),
      tenantId: tenant._id,
      ssoSessionId,
      redirectUrl,
      createdAt: now,
      expiresAt: now + AUTH_CODE_TTL_MS,
    });

    return {
      status: "complete" as const,
      redirectUrl,
      handoffCode,
    };
  },
});

type DenyReason = "ACCESS_REFUSED" | "APP_MFA_REQUIRED";

/** Fecha o pedido como negado e devolve a URL de retorno ao app com `error=access_denied`. */
async function denyPendingRequest(ctx: MutationCtx, requestId: string, reason: DenyReason) {
  const req = await ctx.db
    .query("oidcAuthRequests")
    .withIndex("by_requestId", (q) => q.eq("requestId", requestId))
    .unique();
  if (!req || req.status !== "pending") {
    fail("INVALID_AUTH_REQUEST", "Solicitação de autorização inválida.");
  }
  await ctx.db.patch("oidcAuthRequests", req._id, { status: "denied", deniedReason: reason });

  const session = await getAuthSession(ctx);
  const client = await ctx.db.get("clients", req.clientDocId);
  await recordAudit(ctx, {
    actor: session ? { type: "user", userId: session.userId } : { type: "system" },
    action: "oidc.authorization_denied",
    target: { type: "oidcAuthRequest", id: req._id },
    tenantId: req.tenantId,
    clientId: req.clientDocId,
    ...(reason === "ACCESS_REFUSED" ? {} : { details: { reason } }),
  });

  return {
    redirectUrl: buildDeniedReturnUrl(
      req.redirectUri,
      req.state,
      reason,
      client ? appDisplayName(client) : "app",
    ),
  };
}

/** Recusa o consentimento na SPA e devolve a URL de retorno com `error=access_denied`. */
export const denyAuthorization = mutation({
  args: { requestId: v.string() },
  handler: async (ctx, { requestId }) => await denyPendingRequest(ctx, requestId, "ACCESS_REFUSED"),
});

/**
 * A pessoa desistiu de cadastrar o MFA que o app exige (#30): volta ao app com o erro.
 * A sessão na central continua valendo nos outros apps.
 */
export const denyForAppMfa = mutation({
  args: { requestId: v.string() },
  handler: async (ctx, { requestId }) =>
    await denyPendingRequest(ctx, requestId, "APP_MFA_REQUIRED"),
});

/**
 * Dados da tela /erro quando o acesso foi negado (suspensão, sem acesso, app desativado).
 * Só responde para pedidos negados e ainda vigentes; o `requestId` é um segredo aleatório
 * e o `returnUrl` só aponta para um redirect_uri já validado do client.
 */
export const getDeniedAuthRequest = query({
  args: { requestId: v.string() },
  handler: async (ctx, { requestId }) => {
    const req = await ctx.db
      .query("oidcAuthRequests")
      .withIndex("by_requestId", (q) => q.eq("requestId", requestId))
      .unique();
    if (!req || req.status !== "denied" || !req.deniedReason || Date.now() >= req.expiresAt) {
      return null;
    }
    const tenant = await ctx.db.get("tenants", req.tenantId);
    const client = await ctx.db.get("clients", req.clientDocId);
    if (!tenant || !client) return null;
    const appName = appDisplayName(client);
    return {
      appName,
      reason: req.deniedReason,
      tenantSlug: tenant.slug,
      branding: resolveEffectiveBranding(tenant, client),
      loginPage: client.loginPage,
      returnUrl: buildDeniedReturnUrl(req.redirectUri, req.state, req.deniedReason, appName),
    };
  },
});
