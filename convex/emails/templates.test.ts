import { describe, expect, test } from "vitest";
import { authEmailInPortuguese, inviteEmail, renderEmail } from "./templates";

describe("modelo de e-mail", () => {
  test("monta HTML com botão e a versão em texto com o mesmo link", () => {
    const { html, text } = renderEmail({
      preheader: "Resumo",
      title: "Título",
      paragraphs: ["Primeiro <parágrafo>"],
      button: { label: "Abrir", url: "https://auth.mmlo.app/x?code=abc" },
    });
    expect(html).toContain('href="https://auth.mmlo.app/x?code=abc"');
    expect(html).toContain(">Abrir<");
    expect(html).toContain("Primeiro &lt;parágrafo&gt;");
    expect(html).toContain('lang="pt-BR"');
    expect(text).toContain("https://auth.mmlo.app/x?code=abc");
  });

  test("convite traz quem convidou, o tenant, o e-mail certo e a validade", () => {
    const mail = inviteEmail({
      tenantName: "mmlo",
      inviterName: "Matheus",
      inviterEmail: "matheus@mmlo.app",
      inviteeEmail: "ana@mmlo.app",
      link: "https://auth.mmlo.app/convite?token=t",
      expiresAt: Date.UTC(2026, 11, 17, 12),
    });
    expect(mail.subject).toBe("Matheus te convidou para mmlo");
    expect(mail.html).toContain("matheus@mmlo.app");
    expect(mail.html).toContain("ana@mmlo.app");
    expect(mail.html).toContain("17/12/2026");
    expect(mail.html).toContain(">Aceitar convite<");
  });

  test("perfil com texto próprio: o convite sai em nome do app, sem tenant nem quem convidou", () => {
    const mail = inviteEmail({
      tenantName: "Clientes",
      inviterName: "Matheus",
      inviterEmail: "matheus@mmlo.app",
      inviteeEmail: "ana@mmlo.app",
      link: "https://auth.mmlo.app/convite?token=t",
      expiresAt: Date.UTC(2026, 11, 17, 12),
      presentation: { sender: "Oficina Exemplo", purpose: "acompanhar seu carro" },
    });
    expect(mail.subject).toBe("Oficina Exemplo te convidou para acompanhar seu carro");
    for (const body of [mail.html, mail.text]) {
      expect(body).toContain("Oficina Exemplo");
      expect(body).toContain("ana@mmlo.app");
      expect(body).toContain("17/12/2026");
      expect(body).toContain("https://auth.mmlo.app/convite?token=t");
      expect(body).not.toContain("Clientes");
      expect(body).not.toContain("Matheus");
      expect(body).not.toContain("matheus@mmlo.app");
    }
  });
});

describe("e-mails do login em português", () => {
  const link = "https://auth.mmlo.app/reset-password?code=xyz";
  test("redefinir senha", () => {
    const out = authEmailInPortuguese(
      "Reset your password",
      `Open this link to reset your password:\n\n${link}\n\nThe link stops working after 10 minutes, and works only in the browser you started from.\n\nIf you did not request this email, you can safely ignore it.`,
    );
    expect(out.subject).toBe("Redefina sua senha");
    expect(out.html).toContain(`href="${link}"`);
    expect(out.text).toContain("10 minutos");
    expect(out.text).toContain(link);
  });

  test("validar e-mail", () => {
    const l = "https://auth.mmlo.app/validate-email?code=abc";
    const out = authEmailInPortuguese(
      "Validate your email address",
      `Open this link to validate your email address:\n\n${l}\n\nThe link stops working after 1 hour, and works only in the browser you started from.`,
    );
    expect(out.subject).toBe("Confirme seu e-mail");
    expect(out.text).toContain("1 hora");
  });

  test("avisos de senha e de e-mail trocados", () => {
    expect(authEmailInPortuguese("Your password was changed", "x").subject).toBe(
      "Sua senha foi alterada",
    );
    const changed = authEmailInPortuguese(
      "Your email address was changed",
      "The email address of your account was changed to novo@mmlo.app.\n\nIf you did this...",
    );
    expect(changed.subject).toBe("Seu e-mail de acesso foi alterado");
    expect(changed.html).toContain("novo@mmlo.app");
  });

  test("assunto desconhecido passa como veio, no mesmo modelo", () => {
    const out = authEmailInPortuguese("Something else", "corpo");
    expect(out.subject).toBe("Something else");
    expect(out.text).toContain("corpo");
  });
});
