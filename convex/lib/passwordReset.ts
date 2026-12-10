import { api, internal } from "../_generated/api";
import type { ActionCtx } from "../_generated/server";

/**
 * Redefinição pedida por um admin (painel ou MCP). Não há navegador que pediu para guardar a
 * chave do link, então o e-mail fica retido e sai com a chave junto. Devolve se foi enviado.
 */
export async function sendAdminPasswordReset(
  ctx: Pick<ActionCtx, "runMutation">,
  email: string,
): Promise<boolean> {
  await ctx.runMutation(internal.emails.send.holdNextAuthEmail, { email });
  let browserSecret: string | undefined;
  try {
    const result = (await ctx.runMutation(api.auth.startPasswordRecovery, { email })) as {
      success?: boolean;
      browserSecret?: string;
    };
    if (result.success !== false) browserSecret = result.browserSecret;
  } finally {
    await ctx.runMutation(internal.emails.send.releaseHeldAuthEmail, { email, browserSecret });
  }
  return browserSecret !== undefined;
}
