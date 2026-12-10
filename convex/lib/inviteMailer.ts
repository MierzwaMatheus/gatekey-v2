// Ponto de extensão do envio de convite. O envio real (Resend do mmlo.app, #17) entra
// trocando o mailer padrão; a regra de convite não depende de quem envia.

export type InviteEmail = {
  to: string;
  /** Token em claro, para montar o link de aceite. Não logar. */
  token: string;
  inviteId: string;
  tenant: { slug: string; name: string };
  client: { clientId: string; name: string };
  profile: string;
  expiresAt: number;
};

export interface InviteMailer {
  send(email: InviteEmail): Promise<void>;
}

/** Padrão enquanto não há provedor: não envia; o painel mostra o link para copiar. */
export const noopInviteMailer: InviteMailer = {
  async send() {},
};

let current: InviteMailer = noopInviteMailer;

export function getInviteMailer(): InviteMailer {
  return current;
}

/** Troca o mailer e devolve a função que restaura o anterior. */
export function setInviteMailer(mailer: InviteMailer): () => void {
  const previous = current;
  current = mailer;
  return () => {
    current = previous;
  };
}

export type MockInviteMailer = InviteMailer & { sent: InviteEmail[]; failNext: boolean };

/** Mailer em memória para testes: guarda o que foi enviado; `failNext` simula falha. */
export function createMockInviteMailer(): MockInviteMailer {
  const mock: MockInviteMailer = {
    sent: [],
    failNext: false,
    async send(email) {
      if (mock.failNext) {
        mock.failNext = false;
        throw new Error("falha simulada no envio");
      }
      mock.sent.push(email);
    },
  };
  return mock;
}
