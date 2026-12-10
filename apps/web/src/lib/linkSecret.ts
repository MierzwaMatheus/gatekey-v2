// Redefinição pedida pelo painel ou MCP: o link do e-mail traz a chave (`#s=`) que o Convex Auth
// normalmente guarda no navegador que pediu. A página a coloca no mesmo lugar antes de validar.

/** Chave do Convex Auth para o segredo da recuperação de senha (antes do sufixo do deployment). */
export const RECOVERY_SECRET_KEY = "__convexAuthEmailPasswordRecoverySecret";

export function adoptLinkSecret(
  hash: string,
  convexUrl: string,
  storage: Pick<Storage, "setItem">,
): boolean {
  const secret = new URLSearchParams(hash.replace(/^#/, "")).get("s");
  if (!secret) return false;
  const suffix = convexUrl.replace(/[^a-zA-Z0-9]/g, "");
  storage.setItem(`${RECOVERY_SECRET_KEY}_${suffix}`, secret);
  return true;
}
