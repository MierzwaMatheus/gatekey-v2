/**
 * Mapa central de mensagens amigáveis (pt-BR) do GateKey.
 * Texto curto, pelo efeito: o que aconteceu e o que a pessoa pode fazer.
 * O código técnico sempre acompanha a mensagem (`code`) para ir num detalhe discreto.
 */
import { ConvexError } from "convex/values";

export type FriendlyErrorOptions = {
  /** Nome do app, usado quando a mensagem fala de um app. */
  appName?: string;
  /** Texto para erro sem mapa nem mensagem útil. */
  fallback?: string;
};

export type FriendlyError = {
  message: string;
  /** Código técnico (para suporte). */
  code?: string;
  retryAfterSec?: number;
};

const GENERIC = "Não foi possível concluir a operação. Tente de novo.";
const SERVER_ERROR = "Algo deu errado do nosso lado. Tente de novo em instantes.";
const SESSION_EXPIRED = "Sua sessão expirou. Entre de novo.";
const ADMIN_HINT = "Fale com quem administra o app.";

type Msg = string | ((appName: string | undefined, retryAfterSec?: number) => string);

/** "ao MY·SHORT" / "a este app" (concordância com "acesso", "pedido"...). */
const ao = (app?: string) => (app ? `ao ${app}` : "a este app");

/** Motivos de negação de acesso (fluxo /authorize e `completeAuthorization`). */
const ACCESS_DENIED: Record<string, Msg> = {
  SUSPENDED: (a) => `Seu acesso ${ao(a)} está suspenso. ${ADMIN_HINT}`,
  USER_BLOCKED: (a) => `Seu acesso ${ao(a)} está suspenso. ${ADMIN_HINT}`,
  NOT_INVITED: (a) =>
    `Você ainda não tem acesso ${ao(a)}. Peça um convite a quem administra o app.`,
  NO_ACCESS_SCHEMA: (a) => `Você ainda não tem acesso ${ao(a)}. ${ADMIN_HINT}`,
  REJECTED: (a) => `Seu pedido de acesso ${ao(a)} não foi aprovado. ${ADMIN_HINT}`,
  REVOKED: (a) => `Seu acesso ${ao(a)} foi removido. ${ADMIN_HINT}`,
  CLIENT_DISABLED: (a) =>
    `${a ? `O ${a} está` : "O app está"} desativado no momento. ${ADMIN_HINT}`,
  APP_MFA_REQUIRED: (a) =>
    `${a ? `O ${a}` : "Este app"} exige a verificação em duas etapas. Entre de novo e cadastre o código para continuar.`,
  ACCESS_REFUSED: () =>
    "Você não autorizou o acesso do app. Entre de novo se quiser tentar outra vez.",
};

export function describeAccessDenied(reason: string, appName?: string): FriendlyError {
  const m = ACCESS_DENIED[reason];
  return {
    code: reason,
    message: m ? resolve(m, appName) : `Você não tem acesso ${ao(appName)}.`,
  };
}

/** Erros do protocolo OIDC (parâmetro `error` na volta ao app ou na tela /erro). */
const OIDC: Record<string, Msg> = {
  access_denied: (a) => `Você não tem acesso ${ao(a)}. ${ADMIN_HINT}`,
  login_required: SESSION_EXPIRED,
  interaction_required: SESSION_EXPIRED,
  consent_required: "Falta você autorizar o acesso do app. Entre de novo para continuar.",
  invalid_request: "Este pedido de login não vale mais. Volte ao app e entre de novo.",
  invalid_grant: "Seu login expirou antes de terminar. Tente entrar de novo.",
  invalid_client: `Este app não está configurado para entrar com o GateKey. ${ADMIN_HINT}`,
  unauthorized_client: `Este app está desativado ou não pode usar o GateKey. ${ADMIN_HINT}`,
  client_invalido: `Este app está desativado ou não existe. ${ADMIN_HINT}`,
  redirect_invalido: `O endereço de retorno deste app não está autorizado. ${ADMIN_HINT}`,
  unsupported_response_type: `Este app está mal configurado. ${ADMIN_HINT}`,
  server_error: SERVER_ERROR,
  temporarily_unavailable: "O login está indisponível por um instante. Tente de novo em seguida.",
};

export function describeOidcError(code: string, appName?: string): FriendlyError {
  const m = OIDC[code];
  return { code, message: m ? resolve(m, appName) : GENERIC };
}

/** Códigos do backend (ConvexError) com mensagem do mapa. */
const BACKEND: Record<string, Msg> = {
  ...ACCESS_DENIED,
  UNAUTHENTICATED: SESSION_EXPIRED,
  NOT_LOGGED_IN: SESSION_EXPIRED,
  FORBIDDEN: "Você não tem permissão para fazer isso.",
  USER_NOT_FOUND: "E-mail ou senha inválidos.",
  INVALID_CREDENTIALS: "E-mail ou senha inválidos.",
  EMAIL_TAKEN: "Este e-mail já está cadastrado.",
  EMAIL_NOT_FOUND: "Nenhuma conta encontrada com este e-mail.",
  PASSWORD_TOO_SHORT: "A senha é muito curta.",
  PASSWORD_TOO_LONG: "A senha é muito longa.",
  PASSWORD_HAS_SURROUNDING_WHITESPACE: "A senha não pode começar nem terminar com espaço.",
  INVALID_CHALLENGE: "Este link é inválido ou expirou. Peça um novo.",
  CHALLENGE_EXPIRED: "Este link é inválido ou expirou. Peça um novo.",
  MISSING_SECRET: "Abra o link no mesmo navegador em que você fez o pedido.",
  PASSKEY_NOT_FOUND: "Passkey não reconhecida. Tente outra ou entre com a senha.",
  INVALID_AUTHENTICATION: "Passkey não reconhecida. Tente outra ou entre com a senha.",
  INVALID_AUTH_REQUEST: "Este pedido de login venceu. Volte ao app e entre de novo.",
  INVITE_NOT_FOUND: "Convite não encontrado. Confira o link ou peça outro.",
  INVITE_EXPIRED: "Este convite venceu. Peça um novo a quem convidou você.",
  INVITE_NOT_PENDING: "Este convite já foi usado ou cancelado. Peça um novo se precisar.",
  INVITE_EMAIL_MISMATCH:
    "Este convite é para outro e-mail. Entre com o e-mail que recebeu o convite.",
  DUPLICATE_INVITE: "Já existe um convite pendente para este e-mail.",
  ALREADY_MEMBER: "Esta pessoa já faz parte do tenant.",
  MFA_REQUIRED: "Conclua a verificação em duas etapas para continuar.",
  GOOGLE_EMAIL_NOT_VERIFIED: "O Google não confirmou este e-mail. Entre com senha ou passkey.",
  GOOGLE_LINK_BLOCKED:
    "O Google foi desconectado desta conta. Entre com senha ou passkey e conecte de novo em Minha conta.",
  GOOGLE_LOGIN_NOT_ALLOWED: "Este app não aceita login com Google. Entre com senha ou passkey.",
  GOOGLE_BLOCKED_BY_TENANT_MFA:
    "O tenant exige verificação em duas etapas: o login com Google não pode ser ligado.",
  STRONG_LOGIN_REQUIRED: "O painel exige login com senha ou passkey.",
  EMAIL_MISMATCH: "Digite o e-mail desta conta.",
  CODE_EXPIRED: "O código venceu. Peça um novo.",
  LAST_LOGIN_METHOD: "O Google é o único jeito de entrar nesta conta. Cadastre uma passkey antes.",
  MFA_PENDING: "Conclua a verificação em duas etapas para continuar.",
  MFA_INVALID_CODE: "Código inválido. Confira o app autenticador ou use um código de recuperação.",
  MFA_ENROLLMENT_EXPIRED: "O cadastro venceu. Gere um novo QR code para continuar.",
  MFA_NO_ENROLLMENT: "Nenhum cadastro em andamento. Gere um novo QR code.",
  MFA_ALREADY_ENABLED: "A verificação em duas etapas já está ativa nesta conta.",
  MFA_NOT_ENABLED: "A verificação em duas etapas não está ativa nesta conta.",
  MFA_DISABLED: "A verificação em duas etapas está desligada para a sua conta.",
  MFA_NOT_PENDING: "Esta sessão não está esperando a verificação em duas etapas.",
  MFA_LOCKED: "Verificação em duas etapas bloqueada por excesso de tentativas.",
  MFA_SESSION_ENDED: "Muitos códigos errados. Entre com a senha de novo.",
  RATE_LIMITED: (_a, retry) =>
    retry
      ? `Muitas tentativas. Tente de novo em ${retry}s.`
      : "Muitas tentativas. Espere um pouco e tente de novo.",
  LAST_SUPER_ADMIN:
    "O GateKey precisa de pelo menos um super admin. Indique outro super admin antes.",
  LAST_HOLDER:
    "O app precisa de pelo menos uma pessoa com este perfil. Atribua a outra pessoa antes.",
  SLUG_TAKEN: "Já existe um tenant com este endereço (slug). Escolha outro.",
  CLIENT_ID_TAKEN: "Este ID já é de outro app. Escolha outro.",
  CLIENT_ID_EXHAUSTED: "Não deu para gerar um ID livre agora. Tente de novo.",
  EXTERNAL_ID_TAKEN: "Este identificador externo já está em uso.",
  OUTSIDE_WITHIN: "Este item está fora do que o campo do app permite escolher.",
  INVALID_WITHIN: "A trava do campo precisa de itens válidos deste tenant, sem repetir.",
  INVALID_ENTITY_TYPES: "Os tipos do campo precisam incluir o tipo principal e não se repetir.",
  ENTITY_NAME_TAKEN: "Já existe um item com este nome no mesmo nível. Use outro nome.",
  ENTITY_TYPE_TAKEN: "Já existe um tipo com esta chave.",
  ENTITY_IN_USE: "Esta entidade está em uso por acessos ou convites. Remova-os antes.",
  ENTITY_HAS_CHILDREN: "Esta entidade tem outras abaixo dela. Apague ou mova-as antes.",
  SCHEMA_IN_USE: "Há acessos que dependem do que você está removendo. Ajuste-os antes.",
  ACCESS_NOT_PENDING: "Este pedido de acesso já foi respondido.",
  ACCESS_ALREADY_APPROVED: "Esta pessoa já tem acesso aprovado.",
  PREFS_DISABLED: "As preferências estão desligadas neste app.",
  SECRET_NOT_ALLOWED: "App público (SPA) não usa secret.",
  SECRET_REQUIRED: "App confidencial precisa de secret.",
  INVALID_EMAIL: "E-mail inválido.",
};

const GENERIC_BY_CODE: [RegExp, string][] = [
  [/^NOT_FOUND$/, "Não encontramos o que você procurou. Atualize a página e tente de novo."],
  [
    /^(INVALID_|UNKNOWN_|MISSING_|UNEXPECTED_|DUPLICATE_|MODIFIER_|RESERVED_)/,
    "Há um valor inválido no que você preencheu. Confira os campos.",
  ],
];

type ErrorData = { code?: unknown; message?: unknown; retryAfter?: unknown };

function resolve(m: Msg, appName?: string, retry?: number): string {
  return typeof m === "function" ? m(appName, retry) : m;
}

function extractData(err: unknown): ErrorData | null {
  if (err instanceof ConvexError) {
    const d: unknown = err.data;
    if (d && typeof d === "object") return d as ErrorData;
    if (typeof d === "string") return { message: d };
    return {};
  }
  if (err instanceof Error) {
    // ConvexError serializado como JSON no `message` (o texto cru que o cliente expõe).
    const m = err.message.trim();
    if (m.startsWith("{")) {
      try {
        const parsed = JSON.parse(m) as unknown;
        if (parsed && typeof parsed === "object") return parsed as ErrorData;
      } catch {
        /* texto comum */
      }
    }
  }
  return null;
}

/** Transforma qualquer erro do backend/rede numa mensagem pt-BR curta, mantendo o código. */
export function friendlyError(err: unknown, options: FriendlyErrorOptions = {}): FriendlyError {
  const { appName, fallback = GENERIC } = options;
  const data = extractData(err);
  const code = typeof data?.code === "string" ? data.code : undefined;
  const serverMessage =
    typeof data?.message === "string" && data.message.trim() ? data.message.trim() : undefined;
  const retryAfterSec =
    typeof data?.retryAfter === "number" ? Math.ceil(data.retryAfter) : undefined;

  if (code) {
    const mapped = BACKEND[code];
    const useServer = serverMessage !== undefined && !mapped;
    if (useServer) return { message: serverMessage, code, retryAfterSec };
    if (mapped) return { message: resolve(mapped, appName, retryAfterSec), code, retryAfterSec };
    const byCode = GENERIC_BY_CODE.find(([re]) => re.test(code));
    return { message: byCode ? byCode[1] : fallback, code, retryAfterSec };
  }

  if (data && serverMessage) return { message: serverMessage };

  if (err instanceof Error) {
    if (/Server Error|Request ID|CONVEX/i.test(err.message)) return { message: SERVER_ERROR };
    if (/network|failed to fetch|load failed/i.test(err.message)) {
      return { message: "Sem conexão com o GateKey. Confira sua internet e tente de novo." };
    }
  }
  return { message: fallback };
}
