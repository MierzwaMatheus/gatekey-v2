import type { AuthLoginPageConfig, TenantBrandingConfig } from "@gatekey/ui";
import { useQuery } from "convex/react";
import { useState } from "react";
import { useLocation, type Location } from "react-router";
import { api } from "./convexApi";
import { readPendingAuthRequest, readRecentAuthRequest, type PendingAuthRequest } from "./oidcFlow";

export type AppBrand = {
  tenant?: TenantBrandingConfig;
  loginPage?: AuthLoginPageConfig;
  /** Nome do app que pediu o login, quando há um. */
  appName?: string;
};

function fromSearch(search: string): PendingAuthRequest | null {
  const params = new URLSearchParams(search);
  const requestId = params.get("auth_request")?.trim();
  if (!requestId) return null;
  const tenant = params.get("tenant")?.trim();
  return { requestId, ...(tenant ? { tenant } : {}) };
}

/** Pedido de login a que esta tela pertence: a URL, a tela de origem ou o guardado na aba. */
function findRequest(location: Location, fromEmail: boolean): PendingAuthRequest | null {
  const direct = fromSearch(location.search);
  if (direct) return direct;
  const from = (location.state as { from?: unknown } | null)?.from;
  if (typeof from === "string") {
    const origin = fromSearch(from.split("?")[1] ?? "");
    if (origin) return origin;
    // Veio de outra parte do GateKey (ex.: Minha conta): não é o login de um app.
    if (from.split("?")[0] !== "/login") return null;
  }
  return readPendingAuthRequest() ?? (fromEmail ? readRecentAuthRequest() : null);
}

/**
 * Marca do app nas telas do meio do login (MFA, cadastro, senha). `undefined` enquanto carrega:
 * mostre `AuthLoading`, para a marca do GateKey não piscar antes. Sem app, devolve `{}`.
 * `fromEmail`: tela aberta por link de e-mail, em outra aba, onde o pedido da aba não existe.
 */
export function useAppBrand({ fromEmail = false } = {}): AppBrand | undefined {
  const location = useLocation();
  // Fixo na abertura: concluir ou desistir encerra o pedido com a tela ainda visível.
  const [request] = useState(() => findRequest(location, fromEmail));
  const live = useQuery(
    api.oidc.authorize.getAuthRequest,
    request ? { requestId: request.requestId } : "skip",
  );
  const [known, setKnown] = useState<NonNullable<typeof live> | null>(null);
  if (live && live !== known) setKnown(live);

  if (!request) return {};
  const app = live ?? known;
  if (app) return { tenant: app.branding, loginPage: app.loginPage, appName: app.clientName };
  return live === undefined ? undefined : {};
}
