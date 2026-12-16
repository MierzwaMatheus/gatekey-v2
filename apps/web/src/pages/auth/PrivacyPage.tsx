import { AuthShell } from "@gatekey/ui";
import { Link } from "react-router";

const CONTACT_EMAIL = "matheus@mmlo.app";

const SECTIONS: { title: string; body: string[] }[] = [
  {
    title: "O que é o GateKey",
    body: [
      "O GateKey é o serviço de login dos aplicativos do mmlo. Ele confirma quem você é e diz a cada aplicativo o que você pode acessar nele.",
    ],
  },
  {
    title: "Dados que guardamos",
    body: [
      "Seu e-mail, o nome que você informar e a senha (guardada só como hash, nunca em texto).",
      "Se você ativar, as passkeys e a chave do código de verificação em duas etapas.",
      "Os acessos que você tem em cada aplicativo e um registro das ações feitas na conta, para segurança e auditoria.",
    ],
  },
  {
    title: "Login com Google",
    body: [
      "Quando você entra com o Google, ele nos envia seu nome, e-mail e foto. Guardamos só o e-mail verificado e o identificador da sua conta Google, para reconhecer você nas próximas vezes.",
      "Não pedimos acesso a Gmail, Drive, contatos nem a outros dados da sua conta Google.",
    ],
  },
  {
    title: "Como usamos",
    body: [
      "Para fazer seu login, enviar e-mails da sua conta (confirmação, convite, troca de senha) e proteger a conta contra acesso indevido.",
      "Não vendemos nem compartilhamos seus dados para publicidade. Cada aplicativo recebe só o que precisa para o seu login nele.",
    ],
  },
  {
    title: "Onde os dados ficam",
    body: ["Os dados ficam no Convex, onde o GateKey roda, e os e-mails saem pelo Resend."],
  },
  {
    title: "Seus direitos",
    body: [
      "Você pode ver e mudar seus dados na tela Minha conta, desconectar o Google e encerrar sessões.",
      "Para excluir a conta, use Excluir minha conta, no fim da tela Minha conta: confirmamos com um código no seu e-mail e apagamos seu login, e-mails, senha, passkeys, MFA e acessos. O registro de auditoria fica, sem seu nome nem e-mail. Os dados que cada app guarda ficam no próprio app.",
      "Para pedir uma cópia dos seus dados, escreva para o contato abaixo.",
    ],
  },
];

export function PrivacyPage() {
  return (
    <AuthShell title="Política de Privacidade" subtitle="Atualizada em 16 de dezembro de 2026">
      <div className="grid gap-5 text-sm text-gk-muted">
        {SECTIONS.map((section) => (
          <section key={section.title} className="grid gap-2">
            <h2 className="font-medium text-gk-fg-strong">{section.title}</h2>
            {section.body.map((paragraph) => (
              <p key={paragraph}>{paragraph}</p>
            ))}
          </section>
        ))}
        <section className="grid gap-2">
          <h2 className="font-medium text-gk-fg-strong">Contato</h2>
          <p>
            Dúvidas ou pedidos:{" "}
            <a className="text-gk-fg-strong underline" href={`mailto:${CONTACT_EMAIL}`}>
              {CONTACT_EMAIL}
            </a>
          </p>
        </section>
        <Link to="/login" className="text-gk-fg-strong underline">
          Voltar para o login
        </Link>
      </div>
    </AuthShell>
  );
}
