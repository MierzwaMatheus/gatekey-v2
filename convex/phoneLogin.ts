// Login do computador liberado pelo celular e extensão de sessão temporária (#31).
// As duas coisas pedem a passkey na hora e nunca aceitam uma sessão temporária.
import { v } from "convex/values";
import { components, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import {
  action,
  internalMutation,
  mutation,
  query,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { assertTemporaryMinutes, setTemporaryUntil } from "./account/temporary";
import { recordAudit } from "./audit";
import { RP_ID, SITE_URL } from "./auth";
import {
  CEREMONY_TIMEOUT_MS,
  toBase64Url,
  toDescriptorsJSON,
  vAuthenticationResponseJSON,
  vRequestOptionsJSON,
} from "./authPasskey";
import { assertPermanentSession, getAuthSession, type AuthSessionInfo } from "./authSession";
import { describeDevice } from "./lib/device";
import { fail } from "./lib/errors";
import { loadLiveSession } from "./lib/liveSession";
import { generateOpaqueToken, hashOpaqueToken } from "./oidc/tokens";
import { enforceRateLimit } from "./rateLimit";

const PROOF_PURPOSE = "gatekey:phoneProof";
/** Tempo para digitar o código no computador. */
export const CODE_TTL_MS = 60_000;
/** Tempo para aprovar no celular depois que o código foi digitado. */
export const DECISION_TTL_MS = 3 * 60_000;
/** Tempo para o computador concluir depois da aprovação. */
export const FINISH_TTL_MS = 60_000;
const PURGE_BATCH = 200;

async function requirePhoneSession(ctx: QueryCtx): Promise<AuthSessionInfo> {
  const session = await getAuthSession(ctx);
  if (session === null) fail("UNAUTHENTICATED", "Autenticação necessária.");
  if (session.mfaPending) fail("MFA_REQUIRED", "Verificação MFA pendente.");
  await assertPermanentSession(ctx);
  return session;
}

/** Confere a passkey e que ela é da própria pessoa. */
async function verifyProof(
  ctx: MutationCtx,
  userId: Id<"users">,
  response: typeof vAuthenticationResponseJSON.type,
): Promise<void> {
  const verified = await ctx.runMutation(
    components.authPasskey.authentication.finishAuthentication,
    { purpose: PROOF_PURPOSE, expectedRpId: RP_ID, expectedOrigin: SITE_URL, response },
  );
  if (!verified.success || verified.userId !== userId) {
    fail("INVALID_AUTHENTICATION", "Passkey não reconhecida.");
  }
}

/** Pede a digital (passkey) antes de gerar o código ou estender uma sessão. */
export const startProof = mutation({
  args: {},
  returns: vRequestOptionsJSON,
  handler: async (ctx) => {
    const { userId } = await requirePhoneSession(ctx);
    const passkeys = await ctx.runQuery(components.authPasskey.registration.listPasskeys, {
      userId,
    });
    if (passkeys.length === 0) {
      fail("PASSKEY_REQUIRED", "Cadastre a digital deste celular antes.");
    }
    const { challenge, allowCredentials } = await ctx.runMutation(
      components.authPasskey.authentication.startAuthentication,
      { purpose: PROOF_PURPOSE, userId },
    );
    return {
      challenge: toBase64Url(challenge),
      timeout: CEREMONY_TIMEOUT_MS,
      rpId: RP_ID,
      allowCredentials: toDescriptorsJSON(allowCredentials),
      userVerification: "required" as const,
    };
  },
});

export const storeCode = internalMutation({
  args: { response: vAuthenticationResponseJSON, codeHash: v.string() },
  returns: v.object({ requestId: v.id("phoneLogins"), expiresAt: v.number() }),
  handler: async (ctx, { response, codeHash }) => {
    const { userId, sessionId } = await requirePhoneSession(ctx);
    await verifyProof(ctx, userId, response);
    // Um código por vez: o anterior deixa de valer.
    const old = await ctx.db
      .query("phoneLogins")
      .withIndex("by_userId", (q) => q.eq("userId", userId))
      .collect();
    for (const row of old) await ctx.db.delete("phoneLogins", row._id);
    const now = Date.now();
    const clash = await ctx.db
      .query("phoneLogins")
      .withIndex("by_codeHash", (q) => q.eq("codeHash", codeHash))
      .first();
    if (clash !== null) fail("TRY_AGAIN", "Não deu para gerar o código. Tente de novo.");
    const expiresAt = now + CODE_TTL_MS;
    const requestId = await ctx.db.insert("phoneLogins", {
      userId,
      phoneSessionId: sessionId,
      codeHash,
      status: "waiting",
      expiresAt,
      createdAt: now,
    });
    return { requestId, expiresAt };
  },
});

/** Celular: com a passkey conferida, devolve o código de 8 dígitos. Em action para ser aleatório. */
export const createCode = action({
  args: { response: vAuthenticationResponseJSON },
  returns: v.object({ requestId: v.id("phoneLogins"), code: v.string(), expiresAt: v.number() }),
  handler: async (
    ctx,
    { response },
  ): Promise<{ requestId: Id<"phoneLogins">; code: string; expiresAt: number }> => {
    let n: number;
    // Rejeição para não enviesar: 4.200.000.000 = 42 * 10^8.
    do n = crypto.getRandomValues(new Uint32Array(1))[0]!;
    while (n >= 4_200_000_000);
    const code = String(n % 100_000_000).padStart(8, "0");
    const stored = await ctx.runMutation(internal.phoneLogin.storeCode, {
      response,
      codeHash: await hashOpaqueToken(code),
    });
    return { ...stored, code };
  },
});

export const claimCode = internalMutation({
  args: { codeHash: v.string(), browserHash: v.string(), device: v.optional(v.string()) },
  returns: v.union(v.object({ expiresAt: v.number() }), v.null()),
  handler: async (ctx, { codeHash, browserHash, device }) => {
    const row = await ctx.db
      .query("phoneLogins")
      .withIndex("by_codeHash", (q) => q.eq("codeHash", codeHash))
      .unique();
    if (row === null || row.status !== "waiting" || Date.now() >= row.expiresAt) return null;
    const expiresAt = Date.now() + DECISION_TTL_MS;
    await ctx.db.patch("phoneLogins", row._id, {
      status: "claimed",
      browserHash,
      device,
      expiresAt,
    });
    return { expiresAt };
  },
});

/** Computador: digita o código e recebe o segredo que só este navegador tem. */
export const claim = action({
  args: { code: v.string() },
  returns: v.object({ browserSecret: v.string(), expiresAt: v.number() }),
  handler: async (ctx, { code }): Promise<{ browserSecret: string; expiresAt: number }> => {
    const { ip, userAgent } = await ctx.meta.getRequestMetadata();
    await enforceRateLimit(ctx, "phone_login.ip", ip ?? "unknown");
    const browserSecret = generateOpaqueToken(32);
    const claimed = await ctx.runMutation(internal.phoneLogin.claimCode, {
      codeHash: await hashOpaqueToken(code.replace(/\D/g, "")),
      browserHash: await hashOpaqueToken(browserSecret),
      device: describeDevice(userAgent),
    });
    if (claimed === null) {
      fail("INVALID_PHONE_CODE", "Código inválido ou vencido. Gere outro no celular.");
    }
    return { browserSecret, expiresAt: claimed.expiresAt };
  },
});

const vStatus = v.union(
  v.literal("waiting"),
  v.literal("claimed"),
  v.literal("approved"),
  v.literal("denied"),
  v.literal("completed"),
);

/** Computador: acompanha a decisão. `null` = pedido não existe mais. */
export const browserStatus = query({
  args: { browserSecret: v.string() },
  returns: v.union(vStatus, v.null()),
  handler: async (ctx, { browserSecret }) => {
    const browserHash = await hashOpaqueToken(browserSecret);
    const row = await ctx.db
      .query("phoneLogins")
      .withIndex("by_browserHash", (q) => q.eq("browserHash", browserHash))
      .unique();
    return row?.status ?? null;
  },
});

/** Celular: acompanha o pedido que ele mesmo gerou. */
export const phoneStatus = query({
  args: { requestId: v.id("phoneLogins") },
  returns: v.union(
    v.object({ status: vStatus, device: v.optional(v.string()), expiresAt: v.number() }),
    v.null(),
  ),
  handler: async (ctx, { requestId }) => {
    const session = await getAuthSession(ctx);
    const row = await ctx.db.get("phoneLogins", requestId);
    if (session === null || row === null || row.phoneSessionId !== session.sessionId) return null;
    return { status: row.status, device: row.device, expiresAt: row.expiresAt };
  },
});

/** Celular: aprova com o tempo escolhido (`null` = sessão normal) ou recusa. */
export const decide = mutation({
  args: {
    requestId: v.id("phoneLogins"),
    approve: v.boolean(),
    minutes: v.optional(v.union(v.number(), v.null())),
  },
  returns: v.null(),
  handler: async (ctx, { requestId, approve, minutes }) => {
    const { userId, sessionId } = await requirePhoneSession(ctx);
    const row = await ctx.db.get("phoneLogins", requestId);
    if (
      row === null ||
      row.phoneSessionId !== sessionId ||
      row.status !== "claimed" ||
      Date.now() >= row.expiresAt
    ) {
      fail("PHONE_LOGIN_EXPIRED", "Este pedido venceu. Gere outro código no celular.");
    }
    if (approve) {
      if (minutes === undefined) fail("INVALID_DURATION", "Escolha por quanto tempo liberar.");
      if (minutes !== null) assertTemporaryMinutes(minutes);
    }
    await ctx.db.patch("phoneLogins", row._id, {
      status: approve ? "approved" : "denied",
      ...(approve ? { minutes } : {}),
      expiresAt: Date.now() + FINISH_TTL_MS,
    });
    await recordAudit(ctx, {
      actor: { type: "user", userId },
      action: approve ? "phone_login.approved" : "phone_login.denied",
      target: { type: "user", id: userId },
      details: { device: row.device, ...(approve ? { minutes } : {}) },
    });
    return null;
  },
});

/** Celular: dá mais tempo a uma sessão temporária da própria pessoa, sem novo login nela. */
export const extendSession = mutation({
  args: {
    sessionId: v.string(),
    minutes: v.number(),
    response: vAuthenticationResponseJSON,
  },
  returns: v.object({ temporaryUntil: v.number() }),
  handler: async (ctx, { sessionId, minutes, response }) => {
    const { userId } = await requirePhoneSession(ctx);
    assertTemporaryMinutes(minutes);
    await verifyProof(ctx, userId, response);
    const target = await loadLiveSession(ctx, sessionId);
    if (target === null || target.userId !== userId || target.state === null) {
      fail("NOT_FOUND", "Sessão não encontrada.");
    }
    if (target.state.temporaryUntil === undefined) {
      fail("NOT_TEMPORARY", "Esta sessão não tem prazo.");
    }
    const temporaryUntil = target.state.temporaryUntil + minutes * 60_000;
    await setTemporaryUntil(ctx, target.state, temporaryUntil);
    await recordAudit(ctx, {
      actor: { type: "user", userId },
      action: "session.extended",
      target: { type: "user", id: userId },
      details: { minutes, device: target.state.device },
    });
    return { temporaryUntil };
  },
});

/** Apaga os pedidos vencidos, em lote. */
export const purgeExpired = internalMutation({
  args: {},
  returns: v.number(),
  handler: async (ctx) => {
    const rows = await ctx.db
      .query("phoneLogins")
      .withIndex("by_expiresAt", (q) => q.lt("expiresAt", Date.now()))
      .take(PURGE_BATCH);
    for (const row of rows) await ctx.db.delete("phoneLogins", row._id);
    if (rows.length === PURGE_BATCH) {
      await ctx.scheduler.runAfter(0, internal.phoneLogin.purgeExpired, {});
    }
    return rows.length;
  },
});
