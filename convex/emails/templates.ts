// Modelo único dos e-mails do GateKey (pt-BR): cabeçalho com a marca, um bloco de texto,
// botão e rodapé. HTML em tabelas com estilo inline (funciona no Gmail e no Outlook) e
// versão em texto com o mesmo link.

const BRAND = {
  ink: "#0a0a0a",
  page: "#f4f4f5",
  card: "#ffffff",
  text: "#27272a",
  muted: "#71717a",
  line: "#e4e4e7",
  /** Roxo do GateKey escurecido para o botão ter contraste com texto branco. */
  button: "#7c3aed",
  purple: "#b670f8",
  lime: "#bef264",
};

export type RenderedEmail = { html: string; text: string };
export type EmailWithSubject = RenderedEmail & { subject: string };

export type EmailContent = {
  /** Texto curto que aparece ao lado do assunto na caixa de entrada. */
  preheader: string;
  title: string;
  paragraphs: string[];
  /** Linhas "rótulo: valor" num quadro (quem convidou, validade...). */
  details?: { label: string; value: string }[];
  button?: { label: string; url: string };
  /** Texto pequeno depois do botão (validade, "se não foi você"...). */
  note?: string;
};

export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const font =
  "font-family:'Segoe UI',Roboto,Helvetica,Arial,sans-serif;-webkit-font-smoothing:antialiased;";

export function renderEmail(c: EmailContent): RenderedEmail {
  const e = escapeHtml;
  const paragraphs = c.paragraphs
    .map(
      (p) =>
        `<p style="margin:0 0 16px;${font}font-size:15px;line-height:24px;color:${BRAND.text};">${e(p)}</p>`,
    )
    .join("");
  const details = c.details?.length
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:8px 0 24px;border:1px solid ${BRAND.line};border-radius:8px;border-collapse:separate;">${c.details
        .map(
          (d, i) =>
            `<tr><td style="padding:12px 16px;${i ? `border-top:1px solid ${BRAND.line};` : ""}${font}font-size:13px;color:${BRAND.muted};width:38%;">${e(d.label)}</td><td style="padding:12px 16px;${i ? `border-top:1px solid ${BRAND.line};` : ""}${font}font-size:14px;color:${BRAND.text};font-weight:600;">${e(d.value)}</td></tr>`,
        )
        .join("")}</table>`
    : "";
  const button = c.button
    ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 24px;"><tr><td style="border-radius:8px;background:${BRAND.button};"><a href="${e(c.button.url)}" target="_blank" style="display:inline-block;padding:14px 28px;${font}font-size:15px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:8px;">${e(c.button.label)}</a></td></tr></table>
<p style="margin:0 0 16px;${font}font-size:12px;line-height:18px;color:${BRAND.muted};">Se o botão não abrir, copie este endereço no navegador:<br><a href="${e(c.button.url)}" style="color:${BRAND.button};word-break:break-all;">${e(c.button.url)}</a></p>`
    : "";
  const note = c.note
    ? `<p style="margin:16px 0 0;padding-top:16px;border-top:1px solid ${BRAND.line};${font}font-size:13px;line-height:20px;color:${BRAND.muted};">${e(c.note)}</p>`
    : "";

  const html = `<!DOCTYPE html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${e(c.title)}</title></head>
<body style="margin:0;padding:0;background:${BRAND.page};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${e(c.preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${BRAND.page};"><tr><td align="center" style="padding:32px 16px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;">
<tr><td style="background:${BRAND.ink};border-radius:12px 12px 0 0;padding:20px 32px;border-bottom:3px solid ${BRAND.purple};">
<span style="${font}font-size:20px;font-weight:700;letter-spacing:0.5px;color:#ffffff;">gatekey<span style="color:${BRAND.lime};">_</span></span>
</td></tr>
<tr><td style="background:${BRAND.card};border-radius:0 0 12px 12px;padding:32px;">
<h1 style="margin:0 0 20px;${font}font-size:22px;line-height:30px;color:${BRAND.ink};">${e(c.title)}</h1>
${paragraphs}${details}${button}${note}
</td></tr>
<tr><td align="center" style="padding:20px 16px;${font}font-size:12px;line-height:18px;color:${BRAND.muted};">
Enviado pelo GateKey, o acesso único aos apps do mmlo.<br>Este é um e-mail automático, não precisa responder.
</td></tr>
</table></td></tr></table>
</body></html>`;

  const text = [
    c.title,
    "",
    ...c.paragraphs.flatMap((p) => [p, ""]),
    ...(c.details ?? []).map((d) => `${d.label}: ${d.value}`),
    ...(c.details?.length ? [""] : []),
    ...(c.button ? [`${c.button.label}: ${c.button.url}`, ""] : []),
    ...(c.note ? [c.note, ""] : []),
    "— GateKey",
  ].join("\n");

  return { html, text };
}

/** dd/mm/aaaa no horário de Brasília (o runtime do Convex não garante fuso no Intl). */
export function formatDateBr(ts: number): string {
  const d = new Date(ts - 3 * 3600 * 1000);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getUTCDate())}/${p(d.getUTCMonth() + 1)}/${d.getUTCFullYear()}`;
}

/** dd/mm/aaaa às hh:mm no horário de Brasília. */
export function formatDateTimeBr(ts: number): string {
  const d = new Date(ts - 3 * 3600 * 1000);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${formatDateBr(ts)} às ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
}

/** Aviso ao dono da conta: o MFA foi bloqueado por excesso de códigos errados. */
export function mfaLockedEmail(args: { lockedUntil: number; resetLink: string }): EmailWithSubject {
  const until = formatDateTimeBr(args.lockedUntil);
  return {
    subject: "Verificação em duas etapas bloqueada na sua conta",
    ...renderEmail({
      preheader: `Muitos códigos errados. A verificação volta em ${until}.`,
      title: "Bloqueamos a verificação em duas etapas",
      paragraphs: [
        "Alguém errou várias vezes seguidas o código do seu aplicativo autenticador ao entrar na sua conta. Para proteger você, a verificação em duas etapas ficou bloqueada por um tempo.",
        "Para chegar a essa etapa, a pessoa precisou acertar a sua senha. Se não foi você, troque a senha agora: isso desbloqueia a conta e encerra todas as sessões abertas.",
      ],
      details: [{ label: "Bloqueada até", value: `${until} (horário de Brasília)` }],
      button: { label: "Não fui eu, trocar minha senha", url: args.resetLink },
      note: "Se foi você, espere o prazo acabar ou peça ao administrador para desbloquear.",
    }),
  };
}

export function inviteEmail(args: {
  tenantName: string;
  inviterName: string | null;
  inviterEmail: string | null;
  inviteeEmail: string;
  link: string;
  expiresAt: number;
  /** Texto próprio do perfil: o convite sai em nome do app, sem citar tenant nem pessoa. */
  presentation?: { sender: string; purpose: string };
}): EmailWithSubject {
  if (args.presentation) {
    const subject = `${args.presentation.sender} te convidou para ${args.presentation.purpose}`;
    return {
      subject,
      ...renderEmail({
        preheader: "Aceite o convite para começar.",
        title: subject,
        paragraphs: ["Seu acesso já está pronto: é só aceitar o convite e entrar."],
        details: [
          { label: "Entre com o e-mail", value: args.inviteeEmail },
          { label: "Convite vale até", value: formatDateBr(args.expiresAt) },
        ],
        button: { label: "Aceitar convite", url: args.link },
        note: "Ainda não tem conta? O link leva para o cadastro; use o mesmo e-mail deste convite. Se não esperava este convite, ignore este e-mail.",
      }),
    };
  }
  const who = args.inviterName ?? args.inviterEmail ?? "Um administrador";
  const inviter =
    args.inviterName && args.inviterEmail
      ? `${args.inviterName} (${args.inviterEmail})`
      : (args.inviterEmail ?? args.inviterName ?? "Administrador do GateKey");
  const subject = `${who} te convidou para ${args.tenantName}`;
  return {
    subject,
    ...renderEmail({
      preheader: `Aceite o convite para entrar nos apps de ${args.tenantName}.`,
      title: `Você foi convidado para ${args.tenantName}`,
      paragraphs: [
        `${who} te convidou para usar os apps de ${args.tenantName}. Seus acessos já estão configurados: é só aceitar e entrar.`,
        "Você usa uma conta só, com o mesmo e-mail e senha, para todos os apps.",
      ],
      details: [
        { label: "Convidado por", value: inviter },
        { label: "Entre com o e-mail", value: args.inviteeEmail },
        { label: "Convite vale até", value: formatDateBr(args.expiresAt) },
      ],
      button: { label: "Aceitar convite", url: args.link },
      note: "Ainda não tem conta? O link leva para o cadastro; use o mesmo e-mail deste convite. Se não esperava este convite, ignore este e-mail.",
    }),
  };
}

const URL_RE = /https?:\/\/\S+/;

/** "10 minutes" → "10 minutos", "1 hour" → "1 hora". */
function validityPt(text: string): string | null {
  const m = /stops working after (\d+) (minute|minutes|hour|hours)/.exec(text);
  if (!m) return null;
  const n = Number(m[1]);
  const unit = m[2]!.startsWith("hour")
    ? n === 1
      ? "hora"
      : "horas"
    : n === 1
      ? "minuto"
      : "minutos";
  return `${n} ${unit}`;
}

/**
 * O Convex Auth manda os e-mails dele em inglês e sem modelo. Aqui cada um vira o
 * equivalente em pt-BR no modelo do GateKey, pelo assunto, mantendo o link original.
 */
export function authEmailInPortuguese(subject: string, text: string): EmailWithSubject {
  const link = URL_RE.exec(text)?.[0];
  const validity = validityPt(text);
  // Link com a chave junto (#s=, pedido pelo painel) abre em qualquer navegador.
  const anywhere = link?.includes("#s=") ?? false;
  const linkNote = validity
    ? `O link vale por ${validity}${anywhere ? "" : " e só funciona no navegador onde você pediu"}. Se não foi você, ignore este e-mail.`
    : "Se não foi você, ignore este e-mail.";

  switch (subject) {
    case "Reset your password":
      return {
        subject: "Redefina sua senha",
        ...renderEmail({
          preheader: "Use o link para criar uma senha nova.",
          title: "Redefina sua senha",
          paragraphs: [
            "Recebemos um pedido para criar uma senha nova para a sua conta do GateKey.",
          ],
          button: link ? { label: "Criar senha nova", url: link } : undefined,
          note: linkNote,
        }),
      };
    case "Validate your email address":
      return {
        subject: "Confirme seu e-mail",
        ...renderEmail({
          preheader: "Confirme seu e-mail para terminar de entrar.",
          title: "Confirme seu e-mail",
          paragraphs: ["Falta só confirmar que este e-mail é seu para usar sua conta do GateKey."],
          button: link ? { label: "Confirmar e-mail", url: link } : undefined,
          note: linkNote,
        }),
      };
    case "Your password was changed":
      return {
        subject: "Sua senha foi alterada",
        ...renderEmail({
          preheader: "A senha da sua conta acabou de ser trocada.",
          title: "Sua senha foi alterada",
          paragraphs: [
            "A senha da sua conta do GateKey acabou de ser trocada.",
            "Se foi você, está tudo certo. Se não foi, redefina a senha agora pela tela de login e avise o administrador.",
          ],
        }),
      };
    case "Your email address was changed": {
      const to = /changed to (\S+?)\.?\s*$/m.exec(text)?.[1] ?? "outro endereço";
      return {
        subject: "Seu e-mail de acesso foi alterado",
        ...renderEmail({
          preheader: "O e-mail da sua conta foi trocado.",
          title: "Seu e-mail de acesso foi alterado",
          paragraphs: [
            `O e-mail da sua conta do GateKey foi trocado para ${to}.`,
            "Se foi você, está tudo certo. Se não foi, redefina a senha agora e avise o administrador.",
          ],
        }),
      };
    }
    default:
      return {
        subject,
        ...renderEmail({
          preheader: subject,
          title: subject,
          paragraphs: text.split(/\n{2,}/).filter((p) => p.trim() && p.trim() !== link),
          button: link ? { label: "Abrir", url: link } : undefined,
        }),
      };
  }
}

/** Código para confirmar a exclusão da própria conta (#29). */
export function accountDeletionCodeEmail(args: {
  code: string;
  expiresAt: number;
}): EmailWithSubject {
  const until = formatDateTimeBr(args.expiresAt);
  return {
    subject: "Código para excluir sua conta do GateKey",
    ...renderEmail({
      preheader: `Seu código é ${args.code}. Ele vale até ${until}.`,
      title: "Confirme a exclusão da sua conta",
      paragraphs: [
        "Recebemos um pedido para excluir a sua conta do GateKey. Para confirmar, digite este código na tela Minha conta.",
        "A exclusão não tem volta: você perde o login em todos os apps do mmlo.",
      ],
      details: [
        { label: "Código", value: args.code },
        { label: "Vale até", value: `${until} (horário de Brasília)` },
      ],
      note: "Se não foi você, ignore este e-mail e troque sua senha: a conta não é excluída sem o código.",
    }),
  };
}
