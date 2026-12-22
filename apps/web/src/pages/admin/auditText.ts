import type { FunctionReturnType } from "convex/server";
import type { api } from "../../lib/convexApi";

export type AuditRow = FunctionReturnType<typeof api.admin.audit.search>["page"][number];

type Parts = {
  /** Quem fez. */
  a: string;
  /** Alvo (usuário, app ou tenant), ou vazio. */
  t: string;
  /** Pessoa citada nos detalhes, ou o alvo quando for usuário. */
  p: string;
  /** App do evento com preposição pronta ("no X"), ou vazio. */
  app: string;
  /** Idem, "ao X". */
  ao: string;
  /** Só o nome do app. */
  name_app: string;
  name: string;
  email: string;
  profile: string;
};

type Rule = { label: string; sentence: (x: Parts) => string };

const str = (v: unknown) => (typeof v === "string" ? v : "");

/** Ação -> rótulo do filtro e frase em pt-BR. Ação sem regra cai no texto genérico. */
const RULES: Record<string, Rule> = {
  "user.suspended": {
    label: "Acesso suspenso",
    sentence: (x) => `${x.a} suspendeu o acesso de ${x.t}${x.ao ? ` ${x.ao}` : ""}`,
  },
  "user.reactivated": {
    label: "Acesso reativado",
    sentence: (x) => `${x.a} reativou o acesso de ${x.t}${x.ao ? ` ${x.ao}` : ""}`,
  },
  "grant.created": {
    label: "Acesso concedido",
    sentence: (x) =>
      `${x.a} deu acesso a ${x.p || "uma pessoa"}${x.app ? ` ${x.app}` : ""}${x.profile ? ` (perfil ${x.profile})` : ""}`,
  },
  "grant.revoked": {
    label: "Acesso removido",
    sentence: (x) =>
      `${x.a} removeu o acesso de ${x.p || "uma pessoa"}${x.ao ? ` ${x.ao}` : ""}${x.profile ? ` (perfil ${x.profile})` : ""}`,
  },
  "access.requested": {
    label: "Acesso solicitado",
    sentence: (x) => `${x.p || x.a} pediu acesso${x.ao ? ` ${x.ao}` : ""}`,
  },
  "access.approved": {
    label: "Pedido de acesso aprovado",
    sentence: (x) =>
      `${x.a} aprovou o pedido de acesso de ${x.p || "uma pessoa"}${x.ao ? ` ${x.ao}` : ""}`,
  },
  "access.rejected": {
    label: "Pedido de acesso recusado",
    sentence: (x) =>
      `${x.a} recusou o pedido de acesso de ${x.p || "uma pessoa"}${x.ao ? ` ${x.ao}` : ""}`,
  },
  "client.created": { label: "App criado", sentence: (x) => `${x.a} criou o app ${x.t}` },
  "client.updated": { label: "App alterado", sentence: (x) => `${x.a} alterou o app ${x.t}` },
  "client.secret_rotated": {
    label: "Segredo do app trocado",
    sentence: (x) => `${x.a} trocou o segredo do app ${x.t}`,
  },
  "tenant.created": { label: "Tenant criado", sentence: (x) => `${x.a} criou o tenant ${x.t}` },
  "tenant.updated": { label: "Tenant alterado", sentence: (x) => `${x.a} alterou o tenant ${x.t}` },
  "tenant.member_added": {
    label: "Administrador adicionado",
    sentence: (x) => `${x.a} adicionou ${x.p || x.t || "uma pessoa"} como administrador`,
  },
  "invite.created": {
    label: "Convite enviado",
    sentence: (x) =>
      `${x.a} convidou ${x.email || "uma pessoa"}${x.name_app ? ` para o ${x.name_app}` : ""}`,
  },
  "invite.accepted": {
    label: "Convite aceito",
    sentence: (x) => `${x.email || x.p || x.a} aceitou o convite${x.ao ? ` ${x.ao}` : ""}`,
  },
  "invite.revoked": {
    label: "Convite cancelado",
    sentence: (x) => `${x.a} cancelou o convite de ${x.email || "uma pessoa"}`,
  },
  "invite.expired": {
    label: "Convite expirado",
    sentence: (x) => `O convite de ${x.email || "uma pessoa"} expirou`,
  },
  "tenant_invite.created": {
    label: "Convite de administrador enviado",
    sentence: (x) => `${x.a} convidou ${x.email || "uma pessoa"} para administrar o tenant`,
  },
  "tenant_invite.accepted": {
    label: "Convite de administrador aceito",
    sentence: (x) => `${x.email || x.p || x.a} aceitou o convite para administrar o tenant`,
  },
  "tenant_invite.access_set": {
    label: "Acessos do convite de administrador definidos",
    sentence: (x) => `${x.a} definiu os acessos do convite de ${x.email || "uma pessoa"}`,
  },
  "tenant_invite.revoked": {
    label: "Convite de administrador cancelado",
    sentence: (x) => `${x.a} cancelou o convite de administrador de ${x.email || "uma pessoa"}`,
  },
  "entity.created": {
    label: "Entidade criada",
    sentence: (x) => `${x.a} criou a entidade ${x.name || ""}`.trim(),
  },
  "entity.updated": {
    label: "Entidade alterada",
    sentence: (x) => `${x.a} alterou a entidade ${x.name || ""}`.trim(),
  },
  "entity.deleted": {
    label: "Entidade apagada",
    sentence: (x) => `${x.a} apagou a entidade ${x.name || ""}`.trim(),
  },
  "entity_type.created": {
    label: "Tipo de entidade criado",
    sentence: (x) => `${x.a} criou o tipo de entidade ${x.name || ""}`.trim(),
  },
  "access_schema.updated": {
    label: "Perfis de acesso alterados",
    sentence: (x) => `${x.a} alterou os perfis de acesso${x.app ? ` ${x.app}` : ""}`,
  },
  "announcement.created": {
    label: "Novidade criada",
    sentence: (x) => `${x.a} publicou uma novidade${x.app ? ` ${x.app}` : ""}`,
  },
  "announcement.updated": {
    label: "Novidade alterada",
    sentence: (x) => `${x.a} alterou uma novidade${x.app ? ` ${x.app}` : ""}`,
  },
  "announcement.deleted": {
    label: "Novidade apagada",
    sentence: (x) => `${x.a} apagou uma novidade${x.app ? ` ${x.app}` : ""}`,
  },
  "notification.created": {
    label: "Notificação enviada",
    sentence: (x) => `${x.a} enviou uma notificação${x.app ? ` ${x.app}` : ""}`,
  },
  "superadmin.added": {
    label: "Super admin adicionado",
    sentence: (x) => `${x.a} tornou ${x.t || x.p || "uma pessoa"} super admin`,
  },
  "superadmin.removed": {
    label: "Super admin removido",
    sentence: (x) => `${x.a} tirou ${x.t || x.p || "uma pessoa"} de super admin`,
  },
  "audit.retention_changed": {
    label: "Retenção do audit log alterada",
    sentence: (x) => `${x.a} alterou por quanto tempo o audit log é guardado`,
  },
  "user_profile.metadata_updated": {
    label: "Dados do perfil alterados",
    sentence: (x) => `${x.a} alterou os dados de ${x.t || "uma pessoa"}`,
  },
  "login.failed": {
    label: "Falha de login",
    sentence: (x) => `Falha de login${x.email ? ` de ${x.email}` : ""}`,
  },
  "rate_limit.blocked": {
    label: "Bloqueio por excesso de tentativas",
    sentence: (x) => `${x.a} foi bloqueado por excesso de tentativas`,
  },
  "phone_login.approved": {
    label: "Login liberado pelo celular",
    sentence: (x) => `${x.a} liberou um login pelo celular`,
  },
  "phone_login.denied": {
    label: "Login recusado pelo celular",
    sentence: (x) => `${x.a} recusou um login pelo celular`,
  },
  "phone_login.completed": {
    label: "Entrou com o celular",
    sentence: (x) => `${x.a} entrou em um computador liberado pelo celular`,
  },
  "session.temporary_started": {
    label: "Sessão temporária iniciada",
    sentence: (x) => `${x.a} abriu uma sessão temporária`,
  },
  "session.temporary_expired": {
    label: "Sessão temporária encerrada no prazo",
    sentence: (x) => `A sessão temporária de ${x.t || "uma pessoa"} terminou`,
  },
  "session.extended": {
    label: "Sessão temporária estendida",
    sentence: (x) => `${x.a} deu mais tempo a uma sessão temporária`,
  },
  "session.revoked": {
    label: "Sessão encerrada",
    sentence: (x) => `${x.a} encerrou uma sessão`,
  },
  "mfa.totp_enrolled": {
    label: "Verificação em duas etapas ativada",
    sentence: (x) => `${x.t || x.a} ativou a verificação em duas etapas`,
  },
  "mfa.totp_disabled": {
    label: "Verificação em duas etapas desativada",
    sentence: (x) => `${x.t || x.a} desativou a verificação em duas etapas`,
  },
  "mfa.backup_codes_regenerated": {
    label: "Códigos de backup refeitos",
    sentence: (x) => `${x.t || x.a} gerou novos códigos de backup`,
  },
  "mfa.backup_code_used": {
    label: "Código de backup usado",
    sentence: (x) => `${x.t || x.a} usou um código de backup`,
  },
  "mfa.challenge_failed_repeatedly": {
    label: "Falhas repetidas na verificação em duas etapas",
    sentence: (x) => `${x.t || x.a} errou a verificação em duas etapas várias vezes`,
  },
  "oidc.access_denied": {
    label: "Login negado por falta de acesso",
    sentence: (x) => `${x.t || x.a} tentou entrar${x.app ? ` ${x.app}` : ""} sem ter acesso`,
  },
  "oidc.access_pending": {
    label: "Login com acesso pendente",
    sentence: (x) =>
      `${x.t || x.a} tentou entrar${x.app ? ` ${x.app}` : ""} com o acesso ainda pendente`,
  },
  "oidc.user_blocked": {
    label: "Login bloqueado (conta suspensa)",
    sentence: (x) => `${x.t || x.a} tentou entrar${x.app ? ` ${x.app}` : ""} com a conta suspensa`,
  },
  "oidc.authorization_denied": {
    label: "Login recusado pela pessoa",
    sentence: (x) => `${x.t || x.a} recusou a autorização${x.app ? ` ${x.app}` : ""}`,
  },
  "oidc.client_auth_failed": {
    label: "App com credencial inválida",
    sentence: (x) => `${x.a} falhou ao se autenticar`,
  },
  "oidc.client_credentials_issued": {
    label: "Credencial de servidor emitida",
    sentence: (x) => `${x.a} obteve uma credencial de servidor`,
  },
  "oidc.code_issued": {
    label: "Login iniciado",
    sentence: (x) => `${x.t || x.a} entrou${x.app ? ` ${x.app}` : ""}`,
  },
  "oidc.code_reused": {
    label: "Código de login reaproveitado",
    sentence: (x) => `Um código de login foi reaproveitado${x.app ? ` ${x.app}` : ""}`,
  },
  "oidc.logout": {
    label: "Saída",
    sentence: (x) => `${x.t || x.a} saiu${x.app ? ` ${x.app}` : ""}`,
  },
  "oidc.refresh_reuse_detected": {
    label: "Reuso de sessão detectado",
    sentence: (x) =>
      `Reuso suspeito de sessão detectado${x.app ? ` ${x.app}` : ""}; a sessão foi encerrada`,
  },
  "oidc.token_issued": {
    label: "Sessão emitida",
    sentence: (x) => `${x.t || x.a} iniciou uma sessão${x.app ? ` ${x.app}` : ""}`,
  },
  "oidc.token_refreshed": {
    label: "Sessão renovada",
    sentence: (x) => `${x.t || x.a} renovou a sessão${x.app ? ` ${x.app}` : ""}`,
  },
  "oidc.token_revoked": {
    label: "Sessão encerrada",
    sentence: (x) => `A sessão de ${x.t || x.a} foi encerrada${x.app ? ` ${x.app}` : ""}`,
  },
  "oidc.token_truncated": {
    label: "Dados cortados no token",
    sentence: (x) => `Alguns dados do token de ${x.t || x.a} foram cortados por tamanho`,
  },
};

/** Ações conhecidas com rótulo, para o seletor de filtro. */
export const AUDIT_ACTION_OPTIONS = Object.entries(RULES)
  .map(([value, r]) => ({ value, label: r.label }))
  .sort((x, y) => x.label.localeCompare(y.label, "pt-BR"));

export function actionLabel(action: string): string {
  return RULES[action]?.label ?? action;
}

/** Frase legível em pt-BR para um evento do audit log. */
export function describeAudit(entry: AuditRow): string {
  const { labels, details } = entry;
  const d = details && typeof details === "object" ? (details as Record<string, unknown>) : {};
  const client = labels.client?.name;
  const parts: Parts = {
    a: labels.actor.label,
    t: labels.target?.label ?? "",
    p: labels.subject?.label ?? (labels.target?.type === "user" ? labels.target.label : ""),
    app: client ? `no ${client}` : "",
    ao: client ? `ao ${client}` : "",
    name_app: client ?? "",
    name: str(d.name),
    email: str(d.email),
    profile: labels.profile ?? "",
  };
  const rule = RULES[entry.action];
  return rule ? rule.sentence(parts) : `${parts.a} fez a ação ${entry.action}`;
}
