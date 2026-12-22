// Último passo do login pelo celular (#31): o computador troca o segredo aprovado pela sessão.
import type { AuthCore } from "@convex-dev/auth/server";
import type { RegisteredMutation } from "convex/server";
import { v } from "convex/values";
import { components, internal } from "./_generated/api";
import type { MutationCtx } from "./_generated/server";
import { setTemporaryUntil } from "./account/temporary";
import { recordAudit } from "./audit";
import { extractSessionIdFromJwt } from "./authSession";
import { loadSessionState } from "./lib/liveSession";
import { hashOpaqueToken } from "./oidc/tokens";

type TokenBundle = {
  accessToken: string;
  refreshToken: string;
  refreshTokenExpiresAt: number;
  userId: string;
};

type Result =
  | { status: "complete"; tokens: TokenBundle }
  | { status: "error"; userError: { error: "PHONE_LOGIN_EXPIRED" } };

type BindableCore = AuthCore<"users"> & {
  bindMethod: (options: {
    name: "phone";
    createUser: typeof internal.users.createUser;
    onSignIn: typeof internal.users.onSignIn;
  }) => {
    authMutation: (fn: {
      args: Record<string, unknown>;
      handler: (
        ctx: MutationCtx & {
          convexAuth: {
            completeSignIn: (args: {
              userId: string;
              profile: Record<string, never>;
              authenticatedBy: object;
            }) => Promise<TokenBundle>;
          };
        },
        args: { browserSecret: string },
      ) => Promise<Result>;
    }) => RegisteredMutation<"public", { browserSecret: string }, Promise<Result>>;
  };
};

export function setupPhoneSignIn(core: AuthCore<"users">) {
  const { authMutation } = (core as unknown as BindableCore).bindMethod({
    name: "phone",
    createUser: internal.users.createUser,
    onSignIn: internal.users.onSignIn,
  });

  const finishPhoneSignIn = authMutation({
    args: { browserSecret: v.string() },
    handler: async (ctx, { browserSecret }) => {
      const browserHash = await hashOpaqueToken(browserSecret);
      const row = await ctx.db
        .query("phoneLogins")
        .withIndex("by_browserHash", (q) => q.eq("browserHash", browserHash))
        .unique();
      if (row === null || row.status !== "approved" || Date.now() >= row.expiresAt) {
        return { status: "error", userError: { error: "PHONE_LOGIN_EXPIRED" } };
      }
      await ctx.db.patch("phoneLogins", row._id, { status: "completed" });

      const tokens = await ctx.convexAuth.completeSignIn({
        userId: row.userId,
        profile: {},
        authenticatedBy: components.authPasskey,
      });
      if (typeof row.minutes === "number") {
        const state = await loadSessionState(ctx, extractSessionIdFromJwt(tokens.accessToken));
        // Sem o estado não dá para limitar o tempo: desfaz tudo em vez de abrir sessão normal.
        if (state === null) throw new Error("Sessão sem estado no login pelo celular.");
        await setTemporaryUntil(ctx, state, Date.now() + row.minutes * 60_000);
      }
      await recordAudit(ctx, {
        actor: { type: "user", userId: row.userId },
        action: "phone_login.completed",
        target: { type: "user", id: row.userId },
        details: { device: row.device, minutes: row.minutes },
      });
      return { status: "complete", tokens };
    },
  });

  return { finishPhoneSignIn };
}
