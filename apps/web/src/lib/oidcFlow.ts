const PENDING_AUTH_KEY = "gk_pending_auth_request";
/** Último pedido deste navegador: só para a marca das telas abertas por link de e-mail. */
const RECENT_AUTH_KEY = "gk_recent_auth_request";

export type PendingAuthRequest = {
  requestId: string;
  tenant?: string;
};

export function savePendingAuthRequest(requestId: string, tenant?: string): void {
  try {
    sessionStorage.setItem(PENDING_AUTH_KEY, JSON.stringify({ requestId, tenant }));
  } catch {
    // Ignora falhas de storage em ambientes restritos
  }
  try {
    localStorage.setItem(RECENT_AUTH_KEY, JSON.stringify({ requestId, tenant }));
  } catch {
    // Ignora falhas de storage em ambientes restritos
  }
}

export function readPendingAuthRequest(): PendingAuthRequest | null {
  return readRequest(() => sessionStorage.getItem(PENDING_AUTH_KEY));
}

export function readRecentAuthRequest(): PendingAuthRequest | null {
  return readRequest(() => localStorage.getItem(RECENT_AUTH_KEY));
}

function readRequest(load: () => string | null): PendingAuthRequest | null {
  try {
    const raw = load();
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { requestId?: unknown; tenant?: unknown };
    if (typeof parsed.requestId !== "string" || !parsed.requestId) return null;
    return {
      requestId: parsed.requestId,
      ...(typeof parsed.tenant === "string" && parsed.tenant ? { tenant: parsed.tenant } : {}),
    };
  } catch {
    return null;
  }
}

export function clearPendingAuthRequest(): void {
  try {
    sessionStorage.removeItem(PENDING_AUTH_KEY);
  } catch {
    // Ignora falhas de storage
  }
}

export type ScopeDescription = {
  scope: string;
  title: string;
  description: string;
};

const KNOWN_SCOPES: Record<string, { title: string; description: string }> = {
  openid: {
    title: "Identidade básica",
    description: "Confirmar sua identidade e seu identificador único de usuário.",
  },
  profile: {
    title: "Perfil e permissões",
    description: "Acessar seu nome, preferências básicas e permissões atribuídas neste aplicativo.",
  },
  email: {
    title: "Endereço de e-mail",
    description: "Ver o seu e-mail principal e saber se ele já foi verificado.",
  },
  offline_access: {
    title: "Manter acesso conectado",
    description: "Renovar o acesso em segundo plano sem pedir novo login a cada 5 minutos.",
  },
  "entities:read": {
    title: "Consultar entidades",
    description: "Ler unidades, setores ou entidades vinculadas ao seu acesso.",
  },
  "entities:write": {
    title: "Gerenciar entidades",
    description: "Criar e atualizar entidades do tenant via API.",
  },
  "notifications:write": {
    title: "Enviar notificações",
    description: "Publicar notificações para usuários com acesso ao aplicativo.",
  },
};

export function describeScopes(scopes: readonly string[]): ScopeDescription[] {
  return scopes.map((scope) => {
    const known = KNOWN_SCOPES[scope];
    if (known) {
      return { scope, ...known };
    }
    return {
      scope,
      title: scope,
      description: `Permissão adicional solicitada pelo aplicativo (${scope}).`,
    };
  });
}

const HANDOFF_BINDING_COOKIE_HOST = "__Host-gk_handoff";
const HANDOFF_BINDING_COOKIE_DEV = "gk_handoff";

function generateRandomNonce(bytes = 32): string {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  let binary = "";
  for (const byte of buf) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/**
 * Gera um segredo efêmero de navegador e grava o cookie de vínculo (`__Host-gk_handoff` em HTTPS,
 * `gk_handoff` em HTTP local) para que `POST /t/<slug>/session` recuse Login CSRF / fixação de sessão.
 */
export function createHandoffBrowserBinding(): string {
  const nonce = generateRandomNonce(32);
  const isHttps = typeof window !== "undefined" && window.location.protocol === "https:";
  const cookie = isHttps
    ? `${HANDOFF_BINDING_COOKIE_HOST}=${encodeURIComponent(nonce)}; Path=/; Secure; SameSite=Lax; Max-Age=120`
    : `${HANDOFF_BINDING_COOKIE_DEV}=${encodeURIComponent(nonce)}; Path=/; SameSite=Lax; Max-Age=120`;
  document.cookie = cookie;
  return nonce;
}

/**
 * Submete um formulário HTML POST para `/t/<slug>/session` apenas com o `handoffCode`
 * de uso único para que o servidor grave o cookie HttpOnly `gk_sso` e redirecione (303).
 */
export function submitSsoSessionForm(tenantSlug: string, handoffCode: string): void {
  const form = document.createElement("form");
  form.method = "POST";
  form.action = `/t/${encodeURIComponent(tenantSlug)}/session`;
  form.style.display = "none";

  const codeInput = document.createElement("input");
  codeInput.type = "hidden";
  codeInput.name = "handoffCode";
  codeInput.value = handoffCode;

  form.appendChild(codeInput);
  document.body.appendChild(form);
  form.submit();
  form.remove();
}
