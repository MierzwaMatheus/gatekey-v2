/**
 * Negação de acesso no fluxo OIDC: texto amigável (pt-BR) para `error_description`
 * e montagem da URL de volta ao app. As mesmas frases existem no mapa do front
 * (`apps/web/src/lib/friendlyErrors.ts`); mantenha os dois em sincronia.
 */

const ADMIN_HINT = "Fale com quem administra o app.";

const ao = (appName: string) => `ao ${appName}`;

/** Motivo de negação -> frase para o app mostrar à pessoa. */
export function deniedDescription(reason: string, appName: string): string {
  switch (reason) {
    case "SUSPENDED":
    case "USER_BLOCKED":
      return `Seu acesso ${ao(appName)} está suspenso. ${ADMIN_HINT}`;
    case "NOT_INVITED":
      return `Você ainda não tem acesso ${ao(appName)}. Peça um convite a quem administra o app.`;
    case "NO_ACCESS_SCHEMA":
      return `Você ainda não tem acesso ${ao(appName)}. ${ADMIN_HINT}`;
    case "REJECTED":
      return `Seu pedido de acesso ${ao(appName)} não foi aprovado. ${ADMIN_HINT}`;
    case "REVOKED":
      return `Seu acesso ${ao(appName)} foi removido. ${ADMIN_HINT}`;
    case "CLIENT_DISABLED":
      return `O ${appName} está desativado no momento. ${ADMIN_HINT}`;
    case "APP_MFA_REQUIRED":
      return `O ${appName} exige a verificação em duas etapas. Entre de novo e cadastre o código para continuar.`;
    case "ACCESS_REFUSED":
      return "Você não autorizou o acesso do app. Entre de novo se quiser tentar outra vez.";
    default:
      return `Você não tem acesso ${ao(appName)}. ${ADMIN_HINT}`;
  }
}

export const LOGIN_REQUIRED_DESCRIPTION = "Sua sessão expirou. Entre de novo.";
export const CONSENT_REQUIRED_DESCRIPTION =
  "Falta você autorizar o acesso do app. Entre de novo para continuar.";

/** Nome que a pessoa conhece: o do branding do app, senão o nome do client. */
export function appDisplayName(client: { name: string; branding?: { displayName?: string } }) {
  return client.branding?.displayName ?? client.name;
}

/** URL de retorno ao app com `error=access_denied` e descrição legível. */
export function buildDeniedReturnUrl(
  redirectUri: string,
  state: string | undefined,
  reason: string,
  appName: string,
): string {
  const url = new URL(redirectUri);
  url.searchParams.set("error", "access_denied");
  url.searchParams.set("error_description", deniedDescription(reason, appName));
  if (state !== undefined) url.searchParams.set("state", state);
  return url.toString();
}
