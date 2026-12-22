import { ConvexError } from "convex/values";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import { computeS256Challenge } from "./oidc/pkce";
import { createOidcTest, createTenantAndClient } from "../tests/oidc/setup";
import { sessionIdentity } from "../tests/auth/setup";
import {
  buildAuthenticationResponse,
  buildRegistrationResponse,
  generateTestPasskey,
} from "../tests/auth/webauthnFixture";
import { registerUser, signIn } from "../tests/mfa/setup";

const EMAIL = "ana@mmlo.app";
const MIN = 60_000;
const ORIGIN = "https://auth.mmlo.app";

async function codeOf(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise;
    return undefined;
  } catch (err) {
    if (err instanceof ConvexError) return (err.data as { code?: string }).code;
    throw err;
  }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
});
afterEach(() => {
  vi.useRealTimers();
});

/** O teste do OIDC muda o SITE_URL; a origem da passkey acompanha a que o servidor espera. */
async function setup() {
  const h = createOidcTest();
  const userId = await registerUser(h, EMAIL);
  const phone = await signIn(h.client, EMAIL);
  const origin = await originOf();
  const start = await phone.as.mutation(api.auth.startPasskeyRegistration, {});
  if (!start.success) throw new Error("registro falhou");
  const credential = await generateTestPasskey();
  const finish = await phone.as.mutation(api.auth.finishPasskeyRegistration, {
    response: await buildRegistrationResponse({
      credential,
      challenge: start.options.challenge,
      origin,
    }),
  });
  if (!finish.success) throw new Error("registro falhou");
  const prove = async (as = phone.as) => {
    const options = await as.mutation(api.phoneLogin.startProof, {});
    return await buildAuthenticationResponse({
      credential,
      challenge: options.challenge,
      origin,
      userHandle: start.options.user.id,
    });
  };
  return { ...h, userId, phone, prove };
}

async function originOf(): Promise<string> {
  const { SITE_URL } = await import("./auth");
  return SITE_URL;
}

async function release(s: Awaited<ReturnType<typeof setup>>, minutes: number | null) {
  const { code, requestId } = await s.phone.as.action(api.phoneLogin.createCode, {
    response: await s.prove(),
  });
  const { browserSecret } = await s.client.action(api.phoneLogin.claim, { code });
  await s.phone.as.mutation(api.phoneLogin.decide, { requestId, approve: true, minutes });
  const done = await s.client.mutation(api.auth.finishPhoneSignIn, { browserSecret });
  if (done.status !== "complete") throw new Error("login pelo celular falhou");
  const identity = sessionIdentity(done.tokens);
  return { pc: s.client.withIdentity(identity), sessionId: identity.subject, browserSecret };
}

describe("login pelo celular", () => {
  test("libera o computador com o tempo escolhido e dispensa MFA", async () => {
    const s = await setup();
    const { pc } = await release(s, 60);
    const session = await pc.query(api.auth.getCurrentSession, {});
    expect(session).toMatchObject({
      userId: s.userId,
      authMethod: "phone",
      mfaStatus: "not_required",
    });
    expect(session!.temporaryUntil! - Date.now()).toBeGreaterThan(59 * MIN);
  });

  test("'Meu computador' abre sessão normal", async () => {
    const s = await setup();
    const { pc } = await release(s, null);
    expect((await pc.query(api.auth.getCurrentSession, {}))!.temporaryUntil).toBeUndefined();
  });

  test("sem aprovação não entra; recusado não entra; segredo vale uma vez", async () => {
    const s = await setup();
    const { code, requestId } = await s.phone.as.action(api.phoneLogin.createCode, {
      response: await s.prove(),
    });
    const { browserSecret } = await s.client.action(api.phoneLogin.claim, { code });
    const finish = () => s.client.mutation(api.auth.finishPhoneSignIn, { browserSecret });
    expect((await finish()).status).toBe("error");
    expect(await s.phone.as.query(api.phoneLogin.phoneStatus, { requestId })).toMatchObject({
      status: "claimed",
    });
    await s.phone.as.mutation(api.phoneLogin.decide, { requestId, approve: false });
    expect(await s.client.query(api.phoneLogin.browserStatus, { browserSecret })).toBe("denied");
    expect((await finish()).status).toBe("error");

    const ok = await release(s, 60);
    const again = await s.client.mutation(api.auth.finishPhoneSignIn, {
      browserSecret: ok.browserSecret,
    });
    expect(again.status).toBe("error");
  });

  test("o código vale uma vez e vence em 1 minuto", async () => {
    const s = await setup();
    const claim = (code: string) => s.client.action(api.phoneLogin.claim, { code });
    const first = await s.phone.as.action(api.phoneLogin.createCode, { response: await s.prove() });
    await claim(first.code);
    expect(await codeOf(claim(first.code))).toBe("INVALID_PHONE_CODE");

    const second = await s.phone.as.action(api.phoneLogin.createCode, {
      response: await s.prove(),
    });
    vi.setSystemTime(Date.now() + MIN + 1000);
    expect(await codeOf(claim(second.code))).toBe("INVALID_PHONE_CODE");
  });

  test("limita as tentativas de código por rede", async () => {
    const s = await setup();
    const claim = () => s.client.action(api.phoneLogin.claim, { code: "0000 0000" });
    for (let i = 0; i < 10; i++) expect(await codeOf(claim())).toBe("INVALID_PHONE_CODE");
    expect(await codeOf(claim())).toBe("RATE_LIMITED");
  });

  test("só a sessão que gerou o código aprova", async () => {
    const s = await setup();
    const other = await signIn(s.client, EMAIL);
    const { code, requestId } = await s.phone.as.action(api.phoneLogin.createCode, {
      response: await s.prove(),
    });
    await s.client.action(api.phoneLogin.claim, { code });
    expect(await other.as.query(api.phoneLogin.phoneStatus, { requestId })).toBeNull();
    expect(
      await codeOf(
        other.as.mutation(api.phoneLogin.decide, { requestId, approve: true, minutes: null }),
      ),
    ).toBe("PHONE_LOGIN_EXPIRED");
  });

  test("a passkey de outra pessoa não serve de prova", async () => {
    const s = await setup();
    await registerUser(s, "bia@mmlo.app");
    const bia = await signIn(s.client, "bia@mmlo.app");
    expect(await codeOf(bia.as.mutation(api.phoneLogin.startProof, {}))).toBe("PASSKEY_REQUIRED");
    const response = await s.prove();
    expect(await codeOf(bia.as.action(api.phoneLogin.createCode, { response }))).toBe(
      "INVALID_AUTHENTICATION",
    );
  });

  test("sessão temporária não libera login nem estende a si mesma", async () => {
    const s = await setup();
    const { pc, sessionId } = await release(s, 60);
    expect(await codeOf(pc.mutation(api.phoneLogin.startProof, {}))).toBe("TEMPORARY_SESSION");
    const response = await s.prove();
    expect(
      await codeOf(pc.mutation(api.phoneLogin.extendSession, { sessionId, minutes: 60, response })),
    ).toBe("TEMPORARY_SESSION");
  });

  test("apaga os pedidos vencidos", async () => {
    const s = await setup();
    await s.phone.as.action(api.phoneLogin.createCode, { response: await s.prove() });
    expect(await s.root.mutation(internal.phoneLogin.purgeExpired, {})).toBe(0);
    vi.setSystemTime(Date.now() + 2 * MIN);
    expect(await s.root.mutation(internal.phoneLogin.purgeExpired, {})).toBe(1);
  });
});

describe("prazo da sessão nos apps", () => {
  test("o app acompanha o prazo e a extensão, e para quando a sessão vence", async () => {
    const s = await setup();
    const redirectUri = `${ORIGIN}/callback`;
    const { clientId } = await createTenantAndClient(s, { redirectUris: [redirectUri] });
    const { pc, sessionId } = await release(s, 15);

    const verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
    const auth = await s.root.fetch(
      `/t/mmlo/authorize?response_type=code&client_id=${clientId}&redirect_uri=${encodeURIComponent(redirectUri)}&code_challenge=${await computeS256Challenge(verifier)}&code_challenge_method=S256&scope=openid&state=s`,
    );
    const requestId = new URL(auth.headers.get("location")!).searchParams.get("auth_request")!;
    const done = await pc.mutation(api.oidc.authorize.completeAuthorization, {
      requestId,
      approveConsent: true,
    });
    if (done.status !== "complete") throw new Error("autorização falhou");
    const post = (params: Record<string, string>) =>
      s.root.fetch("/t/mmlo/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ client_id: clientId, ...params }).toString(),
      });
    const first = await (
      await post({
        grant_type: "authorization_code",
        redirect_uri: redirectUri,
        code: new URL(done.redirectUrl).searchParams.get("code")!,
        code_verifier: verifier,
      })
    ).json();
    expect(first.expires_in).toBe(300);

    const refresh = (token: string) => post({ grant_type: "refresh_token", refresh_token: token });
    vi.setSystemTime(Date.now() + 13 * MIN);
    const second = await (await refresh(first.refresh_token)).json();
    expect(second.expires_in).toBeLessThanOrEqual(120);

    await s.phone.as.mutation(api.phoneLogin.extendSession, {
      sessionId,
      minutes: 60,
      response: await s.prove(),
    });
    vi.setSystemTime(Date.now() + 30 * MIN);
    await s.root.mutation(internal.account.temporary.expire, { sessionId });
    const third = await (await refresh(second.refresh_token)).json();
    expect(third.expires_in).toBe(300);

    vi.setSystemTime(Date.now() + 60 * MIN);
    expect((await refresh(third.refresh_token)).status).toBe(400);
  });
});
