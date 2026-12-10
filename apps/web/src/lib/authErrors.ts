export type AuthUserError = {
  error: string;
  retryAfterMs?: number;
  cause?: unknown;
};

export function formatAuthError(userError: AuthUserError): string {
  switch (userError.error) {
    case "INVALID_CREDENTIALS":
    case "USER_NOT_FOUND":
      return "E-mail ou senha inválidos.";
    case "EMAIL_TAKEN":
      return "Este e-mail já está cadastrado.";
    case "EMAIL_NOT_FOUND":
      return "Nenhuma conta encontrada com este e-mail.";
    case "PASSWORD_TOO_SHORT":
      return "A senha é muito curta.";
    case "PASSWORD_TOO_LONG":
      return "A senha é muito longa.";
    case "PASSWORD_HAS_SURROUNDING_WHITESPACE":
      return "A senha não pode começar ou terminar com espaços.";
    case "RATE_LIMITED": {
      const secs = Math.max(1, Math.ceil((userError.retryAfterMs ?? 60_000) / 1000));
      return `Muitas tentativas. Tente novamente em ${secs}s.`;
    }
    case "INVALID_CHALLENGE":
    case "CHALLENGE_EXPIRED":
      return "Este link é inválido ou expirou. Solicite um novo.";
    case "MISSING_SECRET":
      return "Abra o link no mesmo navegador em que você iniciou a solicitação.";
    case "NOT_LOGGED_IN":
      return "Você precisa estar conectado para concluir esta ação.";
    case "PASSKEY_NOT_FOUND":
    case "INVALID_AUTHENTICATION":
      return "Passkey não reconhecida ou inválida.";
    default:
      return "Não foi possível concluir a operação. Tente novamente.";
  }
}
