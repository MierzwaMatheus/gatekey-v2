/**
 * Erros do login em texto amigável (pt-BR) para o app mostrar à pessoa.
 * Cobre o retorno OIDC (`?error=...`), a troca do code, a renovação da sessão e falhas de rede.
 */

export type GateKeyErrorDescription = {
  /** Frase curta em pt-BR: o que aconteceu e o que a pessoa pode fazer. */
  message: string;
  /** Código técnico (ex.: `access_denied`), para um detalhe discreto ou o suporte. */
  code?: string;
};

export type DescribeGateKeyErrorOptions = {
  /** Nome do app, usado quando a frase fala dele. */
  appName?: string;
};

const GENERIC = "Não foi possível entrar. Tente de novo.";
const SESSION_EXPIRED = "Sua sessão expirou. Entre de novo.";
const RETRY_LOGIN = "Não foi possível confirmar o login. Tente entrar de novo.";
const ADMIN_HINT = "Fale com quem administra o app.";

const BY_CODE: Record<string, string> = {
  login_required: SESSION_EXPIRED,
  interaction_required: SESSION_EXPIRED,
  consent_required: "Falta você autorizar o acesso do app. Entre de novo para continuar.",
  invalid_request: "Este pedido de login não vale mais. Volte ao app e entre de novo.",
  invalid_grant: "Seu login expirou antes de terminar. Tente entrar de novo.",
  invalid_client: `Este app não está configurado para entrar com o GateKey. ${ADMIN_HINT}`,
  unauthorized_client: `Este app está desativado ou não pode usar o GateKey. ${ADMIN_HINT}`,
  unsupported_response_type: `Este app está mal configurado. ${ADMIN_HINT}`,
  server_error: "Algo deu errado do nosso lado. Tente de novo em instantes.",
  temporarily_unavailable: "O login está indisponível por um instante. Tente de novo em seguida.",
  // Códigos do próprio SDK
  invalid_callback: RETRY_LOGIN,
  state_mismatch: RETRY_LOGIN,
  token_error: RETRY_LOGIN,
  invalid_token_response: RETRY_LOGIN,
  missing_id_token: RETRY_LOGIN,
  refresh_failed: SESSION_EXPIRED,
  invalid_token: SESSION_EXPIRED,
  network_error: "Sem conexão com o login. Confira sua internet e tente de novo.",
  http_429: "Muitas tentativas. Espere um pouco e tente de novo.",
};

function isCodedError(
  error: unknown,
): error is { code: string; message?: string; stateVerified?: boolean } {
  return (
    typeof error === "object" &&
    error !== null &&
    typeof (error as { code?: unknown }).code === "string"
  );
}

export function looksLikeNetworkError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return error instanceof TypeError || /failed to fetch|network|load failed/i.test(error.message);
}

/**
 * Transforma o erro do login (o `error` de `useGateKey()`, ou o que `handleCallback` lança)
 * numa frase pt-BR amigável, mantendo o código técnico à parte.
 *
 * `access_denied` só usa a frase enviada pelo GateKey quando `stateVerified` for `true`
 * (ou seja, quando o `state` do callback bateu com a transação pendente); caso contrário,
 * cai na frase fixa do mapa para impedir injeção de texto via URL.
 */
export function describeGateKeyError(
  error: unknown,
  options: DescribeGateKeyErrorOptions = {},
): GateKeyErrorDescription {
  if (isCodedError(error)) {
    const { code } = error;
    if (code === "access_denied") {
      if (error.stateVerified === true) {
        const text = typeof error.message === "string" ? error.message.trim() : "";
        if (text && text !== code) return { code, message: text };
      }
      const app = options.appName ? `ao ${options.appName}` : "a este app";
      return { code, message: `Você não tem acesso ${app}. ${ADMIN_HINT}` };
    }
    const mapped = BY_CODE[code];
    if (mapped) return { code, message: mapped };
    if (/^http_5\d\d$/.test(code)) {
      return {
        code,
        message: "O login está fora do ar por um instante. Tente de novo em seguida.",
      };
    }
    return { code, message: GENERIC };
  }
  if (looksLikeNetworkError(error)) {
    return { code: "network_error", message: BY_CODE.network_error! };
  }
  return { message: GENERIC };
}

/** Mensagem que o `GateKeyError` carrega: já amigável, com o texto técnico guardado em `detail`. */
export function friendlyMessageFor(
  code: string,
  rawMessage: string,
  options?: { stateVerified?: boolean },
): string {
  const stateVerified = options?.stateVerified === true;
  const raw = rawMessage.trim();
  // access_denied sem frase própria confiável fica para o describeGateKeyError (que sabe o nome do app).
  if (code === "access_denied" && (!stateVerified || !raw || raw === code)) {
    return describeGateKeyError({ code, message: rawMessage, stateVerified: false }).message;
  }
  return describeGateKeyError({ code, message: rawMessage, stateVerified }).message;
}
