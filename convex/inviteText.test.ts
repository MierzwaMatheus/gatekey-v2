// Texto do convite com o nome da entidade: `{dimension.<chave>.name}` em `invite` do perfil.
import { describe, expect, test } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { sentEmails } from "../tests/auth/setup";
import { createScopeTest } from "../tests/access/scope";
import { cleanName, expandInviteText, inviteTextProblem } from "./lib/inviteText";
import { tenantIssuer } from "./oidc/config";

const system = { type: "system" as const };

describe("molde do texto", () => {
  const names = (map: Record<string, string[]>) => new Map(Object.entries(map));

  test("troca o marcador pelo nome; texto sem marcador não muda", () => {
    const n = names({ unidade: ["Loja SP"], setor: ["Caixa", "Estoque"] });
    expect(expandInviteText("{dimension.unidade.name}", n)).toBe("Loja SP");
    expect(expandInviteText("ver {dimension.setor.name} da {dimension.unidade.name}", n)).toBe(
      "ver Caixa, Estoque da Loja SP",
    );
    expect(expandInviteText("  acompanhar $& pedidos {solto", n)).toBe(
      "  acompanhar $& pedidos {solto",
    );
  });

  test("nome é texto de terceiro: não vira molde, não quebra linha, não cresce sem fim", () => {
    const evil = "{dimension.setor.name} $& \r\nBcc: x@y.z\u2028fim\u202e";
    expect(
      expandInviteText("{dimension.unidade.name}", names({ unidade: [evil], setor: ["S"] })),
    ).toBe("{dimension.setor.name} $& Bcc: x@y.z fim");
    expect(cleanName("a".repeat(500)).length).toBeLessThanOrEqual(80);
    // Lista longa também cabe no assunto.
    const many = expandInviteText(
      "{dimension.setor.name}",
      names({ setor: Array.from({ length: 50 }, (_, i) => `Setor ${i}`) }),
    )!;
    expect(many.length).toBeLessThanOrEqual(80);
  });

  test("sem nome para pôr no lugar, não há texto", () => {
    expect(expandInviteText("{dimension.unidade.name}", names({}))).toBeNull();
    expect(expandInviteText("{dimension.unidade.name}", names({ unidade: [" \n "] }))).toBeNull();
  });

  test("marcador inválido é apontado", () => {
    expect(inviteTextProblem("Loja {dimension.unidade.name}", ["unidade"])).toBeNull();
    expect(inviteTextProblem("Loja", [])).toBeNull();
    expect(inviteTextProblem("{dimension.rede.loja.name}", ["rede.loja"])).toBeNull();
    for (const bad of [
      "{profile}",
      "{dimension.unidade}",
      "{dimension.unidade.id}",
      "{dimension.outra.name}",
      "{dimension.unidade.name",
      "dimension.unidade.name}",
      "{}",
      "{{dimension.unidade.name}}",
    ]) {
      expect(inviteTextProblem(bad, ["unidade"]), bad).not.toBeNull();
    }
  });
});

async function setup(invite: { sender: string; purpose: string }, lojaName?: string) {
  const s = await createScopeTest();
  const save = (text: typeof invite) =>
    s.root.mutation(internal.accessSchema.set, {
      actor: system,
      clientId: s.clientId,
      ...s.schema,
      profiles: s.schema.profiles.map((p) => (p.key === "caixa" ? { ...p, invite: text } : p)),
    });
  await save(invite);
  if (lojaName !== undefined) {
    await s.root.run(async (ctx) => await ctx.db.patch("entities", s.lojaA, { name: lojaName }));
  }
  const sent = async (email: string) => {
    const mail = (await sentEmails(s.root)).find((m) => m.to.includes(email))!;
    const token = decodeURIComponent(/token=([^\s"&<]+)/.exec(mail.text ?? "")![1]!);
    return { mail, page: await s.root.query(api.tenantInvites.getByToken, { token }) };
  };
  const input = (loja: Id<"entities">) => ({
    profile: "caixa",
    dimensions: [{ dimension: "unidade", entityId: loja }],
  });
  return { s, save, sent, input };
}

const TEXT = { sender: "{dimension.unidade.name}", purpose: "operar o caixa" };

describe("convite com o nome da entidade", () => {
  test("gestão delegada e API de gestão mandam o nome; o texto fica gravado no convite", async () => {
    const { s, sent, input } = await setup(TEXT);
    await s.root.action(internal.management.invites.invite, {
      actor: system,
      tenantId: s.tenantId,
      clientId: s.clientId,
      email: "ana@exemplo.com",
      ...input(s.lojaA),
    });
    const ana = await sent("ana@exemplo.com");
    expect(ana.mail.subject).toBe("Loja A te convidou para operar o caixa");
    expect(ana.page?.presentation).toEqual({ sender: "Loja A", purpose: "operar o caixa" });

    const { runDelegatedInvite } = await delegated(s);
    await runDelegatedInvite("beto@exemplo.com", input(s.lojaA));
    expect((await sent("beto@exemplo.com")).mail.subject).toBe(
      "Loja A te convidou para operar o caixa",
    );
  });

  test("nome com HTML e quebra de linha: escapado no corpo, assunto numa linha só", async () => {
    const { s, sent, input } = await setup(TEXT, 'Loja <img src=x onerror="a">\r\nBcc: x@y.z');
    await s.root.action(internal.management.invites.invite, {
      actor: system,
      tenantId: s.tenantId,
      clientId: s.clientId,
      email: "ana@exemplo.com",
      ...input(s.lojaA),
    });
    const { mail } = await sent("ana@exemplo.com");
    expect(mail.subject).not.toMatch(/[\r\n]/);
    expect(mail.html).not.toContain("<img");
    expect(mail.html).toContain("&lt;img src=x onerror=&quot;a&quot;&gt;");
  });

  test("marcador inválido é recusado ao salvar o accessSchema", async () => {
    const { save } = await setup(TEXT);
    // "setor" existe no app, mas não no perfil "caixa".
    for (const bad of ["{dimension.setor.name}", "{dimension.unidade.id}", "Loja {unidade}"]) {
      await expect(save({ ...TEXT, sender: bad })).rejects.toThrow(/INVALID_INVITE_TEXT/);
      await expect(save({ ...TEXT, purpose: bad })).rejects.toThrow(/INVALID_INVITE_TEXT/);
    }
  });

  test("entidade de outro tenant não empresta o nome", async () => {
    const { s, sent } = await setup(TEXT);
    const outro = await s.root.mutation(internal.tenants.create, {
      actor: system,
      slug: "outro",
      name: "Outro",
    });
    const alheia = await s.root.run(
      async (ctx) =>
        await ctx.db.insert("entities", { tenantId: outro, type: "loja", name: "Segredo" }),
    );
    await s.root.action(internal.tenantInvites.send, {
      actor: system,
      tenantId: s.tenantId,
      email: "ana@exemplo.com",
      forProfile: {
        clientId: s.clientId,
        profile: "caixa",
        dimensions: [{ dimension: "unidade", entityId: alheia }],
      },
    });
    const { mail, page } = await sent("ana@exemplo.com");
    expect(`${mail.subject}${mail.text}`).not.toContain("Segredo");
    expect(page?.presentation).toBeNull();
  });
});

/** Convite pela gestão delegada, com a API HTTP e o token de quem gerencia. */
async function delegated(s: Awaited<ReturnType<typeof createScopeTest>>) {
  const { token } = await s.root.action(internal.keyring.actions.sign, {
    issuer: tenantIssuer("varejo"),
    audience: "vendas",
    subject: s.managerA,
    ttlSeconds: 300,
    typ: "at+jwt",
    payload: { gv: 1 },
  });
  return {
    runDelegatedInvite: async (email: string, grant: object) => {
      const res = await s.root.fetch("/t/varejo/api/user-management/users/invite", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ email, grants: [grant] }),
      });
      expect(res.status).toBe(201);
    },
  };
}
