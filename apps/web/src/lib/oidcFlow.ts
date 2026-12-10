const PENDING_AUTH_KEY = "gk_pending_auth_request";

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
}

export function readPendingAuthRequest(): PendingAuthRequest | null {
  try {
    const raw = sessionStorage.getItem(PENDING_AUTH_KEY);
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

/**
 * Submete um formulário HTML POST para `/t/<slug>/session` para gravar o cookie HttpOnly `gk_sso`
 * e redirecionar (303) o navegador para o `redirectUrl` validado.
 */
export function submitSsoSessionForm(
  tenantSlug: string,
  ssoToken: string,
  redirectUrl: string,
): void {
  const form = document.createElement("form");
  form.method = "POST";
  form.action = `/t/${encodeURIComponent(tenantSlug)}/session`;
  form.style.display = "none";

  const tokenInput = document.createElement("input");
  tokenInput.type = "hidden";
  tokenInput.name = "ssoToken";
  tokenInput.value = ssoToken;

  const redirectInput = document.createElement("input");
  redirectInput.type = "hidden";
  redirectInput.name = "redirectUrl";
  redirectInput.value = redirectUrl;

  form.appendChild(tokenInput);
  form.appendChild(redirectInput);
  document.body.appendChild(form);
  form.submit();
  form.remove();
}
