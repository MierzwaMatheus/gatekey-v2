import { describe, expect, test } from "vitest";
import { api, internal } from "../_generated/api";
import { computeS256Challenge } from "./pkce";
import { createOidcTest, createTenantAndClient, createVerifiedUser } from "../../tests/oidc/setup";

const VERIFIER = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
const SYSTEM_ACTOR = { type: "system" as const };
const REDIRECT = "https://app.mmlo.app/callback";

async function authorizeUrl(clientId: string, extra = "") {
  const challenge = await computeS256Challenge(VERIFIER);
  return (
    `/t/mmlo/authorize?response_type=code&client_id=${clientId}` +
    `&redirect_uri=${encodeURIComponent(REDIRECT)}&code_challenge=${challenge}` +
    `&code_challenge_method=S256&scope=openid&state=st1${extra}`
  );
}

describe("negação de acesso: mensagem amigável e tela do GateKey", () => {
  test("sem convite: error_description em pt-BR com o nome do app e tela de erro consultável", async () => {
    const harness = createOidcTest();
    const { clientId } = await createTenantAndClient(harness, {
      slug: "mmlo",
      name: "MY·SHORT",
      signupMode: "invite",
      redirectUris: [REDIRECT],
    });
    const user = await createVerifiedUser(harness, "semconvite@mmlo.app");
    const res = await harness.root.fetch(await authorizeUrl(clientId));
    const requestId = new URL(res.headers.get("location")!).searchParams.get("auth_request")!;

    const result = await user.asUser.mutation(api.oidc.authorize.completeAuthorization, {
      requestId,
      approveConsent: true,
    });
    if (result.status !== "denied") throw new Error("expected denied");
    const cb = new URL(result.redirectUrl);
    expect(cb.searchParams.get("error")).toBe("access_denied");
    expect(cb.searchParams.get("error_description")).toBe(
      "Você ainda não tem acesso ao MY·SHORT. Peça um convite a quem administra o app.",
    );

    const denied = await harness.root.query(api.oidc.authorize.getDeniedAuthRequest, {
      requestId,
    });
    expect(denied).toMatchObject({
      appName: "MY·SHORT",
      reason: "NOT_INVITED",
      tenantSlug: "mmlo",
      returnUrl: result.redirectUrl,
    });
  });

  test("pessoa suspensa recebe 'denied' (não um erro técnico) com motivo USER_BLOCKED", async () => {
    const harness = createOidcTest();
    const { clientId, tenantId, clientDocId } = await createTenantAndClient(harness, {
      slug: "mmlo",
      name: "MY·SHORT",
      redirectUris: [REDIRECT],
    });
    const user = await createVerifiedUser(harness, "suspensa@mmlo.app");
    const res = await harness.root.fetch(await authorizeUrl(clientId));
    const requestId = new URL(res.headers.get("location")!).searchParams.get("auth_request")!;
    await harness.root.mutation(internal.oidc.store.blockUser, {
      userId: user.userId,
      tenantId,
      clientId: clientDocId,
    });

    const result = await user.asUser.mutation(api.oidc.authorize.completeAuthorization, {
      requestId,
      approveConsent: true,
    });
    if (result.status !== "denied") throw new Error("expected denied");
    expect(result.reason).toBe("USER_BLOCKED");
    expect(new URL(result.redirectUrl).searchParams.get("error_description")).toBe(
      "Seu acesso ao MY·SHORT está suspenso. Fale com quem administra o app.",
    );
  });

  test("getDeniedAuthRequest não responde para pedido pendente ou inexistente", async () => {
    const harness = createOidcTest();
    const { clientId } = await createTenantAndClient(harness, {
      slug: "mmlo",
      redirectUris: [REDIRECT],
    });
    const res = await harness.root.fetch(await authorizeUrl(clientId));
    const requestId = new URL(res.headers.get("location")!).searchParams.get("auth_request")!;
    expect(
      await harness.root.query(api.oidc.authorize.getDeniedAuthRequest, { requestId }),
    ).toBeNull();
    expect(
      await harness.root.query(api.oidc.authorize.getDeniedAuthRequest, { requestId: "nope" }),
    ).toBeNull();
  });

  test("SSO direto com acesso revogado abre a tela /erro do GateKey; prompt=none devolve ao app", async () => {
    const harness = createOidcTest();
    const { clientId, clientDocId } = await createTenantAndClient(harness, {
      slug: "mmlo",
      name: "MY·SHORT",
      redirectUris: [REDIRECT],
    });
    const user = await createVerifiedUser(harness, "revogada@mmlo.app");
    const res = await harness.root.fetch(await authorizeUrl(clientId));
    const requestId = new URL(res.headers.get("location")!).searchParams.get("auth_request")!;
    const browserBinding = "denied-screen-test-browser-binding-123";
    const ok = await user.asUser.mutation(api.oidc.authorize.completeAuthorization, {
      requestId,
      approveConsent: true,
      browserBinding,
    });
    if (ok.status !== "complete") throw new Error(`expected complete, got ${ok.status}`);
    const sessionRes = await harness.root.fetch("/t/mmlo/session", {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Origin: "https://auth.mmlo.app",
        "Sec-Fetch-Site": "same-origin",
        Cookie: `__Host-gk_handoff=${encodeURIComponent(browserBinding)}`,
      },
      body: new URLSearchParams({ handoffCode: ok.handoffCode }).toString(),
    });
    const ssoCookie = (sessionRes.headers.get("set-cookie") ?? "").split(";")[0]!;
    const grants = await harness.root.query(internal.grants.listForUserClient, {
      userId: user.userId,
      clientId: clientDocId,
    });
    await harness.root.mutation(internal.grants.revoke, {
      actor: SYSTEM_ACTOR,
      grantId: grants[0]!._id,
    });

    const screen = await harness.root.fetch(await authorizeUrl(clientId), {
      headers: { Cookie: ssoCookie },
    });
    expect(screen.status).toBe(302);
    const loc = new URL(screen.headers.get("location")!);
    expect(loc.pathname).toBe("/erro");
    const deniedId = loc.searchParams.get("auth_request")!;
    const denied = await harness.root.query(api.oidc.authorize.getDeniedAuthRequest, {
      requestId: deniedId,
    });
    expect(denied).toMatchObject({ appName: "MY·SHORT", reason: "REVOKED" });
    const back = new URL(denied!.returnUrl);
    expect(back.searchParams.get("error")).toBe("access_denied");
    expect(back.searchParams.get("state")).toBe("st1");

    const silent = await harness.root.fetch(await authorizeUrl(clientId, "&prompt=none"), {
      headers: { Cookie: ssoCookie },
    });
    const silentLoc = new URL(silent.headers.get("location")!);
    expect(silentLoc.origin + silentLoc.pathname).toBe(REDIRECT);
    expect(silentLoc.searchParams.get("error")).toBe("access_denied");
    expect(silentLoc.searchParams.get("error_description")).toContain("MY·SHORT");
  });

  test("app desativado: o navegador cai na tela /erro do GateKey, não em JSON", async () => {
    const harness = createOidcTest();
    const { clientId, clientDocId } = await createTenantAndClient(harness, {
      slug: "mmlo",
      name: "MY·SHORT",
      redirectUris: [REDIRECT],
    });
    await harness.root.run(async (ctx) => {
      await ctx.db.patch("clients", clientDocId, { disabled: true });
    });
    const res = await harness.root.fetch(await authorizeUrl(clientId));
    expect(res.status).toBe(302);
    const loc = new URL(res.headers.get("location")!);
    expect(loc.pathname).toBe("/erro");
    expect(loc.searchParams.get("code")).toBe("client_invalido");
    expect(loc.searchParams.get("tenant")).toBe("mmlo");
  });
});
