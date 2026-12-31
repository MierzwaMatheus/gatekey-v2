import "@testing-library/jest-dom/vitest";
import { useAuthActions } from "@convex-dev/auth/react";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import type { ConvexReactClient } from "convex/react";
import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SessionProvider } from "./SessionProvider";

const b64 = (value: unknown) => btoa(JSON.stringify(value)).replace(/=+$/, "");
/** Token de uma sessão: o `sub` é o id da sessão, `n` muda a cada renovação. */
const token = (sessionId: string, n = 1) =>
  `${b64({ alg: "none" })}.${b64({ sub: sessionId, n, exp: Date.now() / 1000 + 3600 })}.x`;
const bundle = (accessToken: string) => ({
  accessToken,
  refreshToken: `r-${accessToken}`,
  refreshTokenExpiresAt: Date.now() + 86_400_000,
  userId: "u1",
});

/** Conexão falsa: guarda com qual token ela se apresentou ao servidor por último. */
function fakeClient() {
  const state: { presented: string | null } = { presented: null };
  const client = {
    url: "https://teste.convex.cloud",
    setAuth: (
      fetchToken: (args: { forceRefreshToken: boolean }) => Promise<string | null>,
      onChange: (ok: boolean) => void,
    ) => {
      void fetchToken({ forceRefreshToken: false }).then((value) => {
        state.presented = value;
        onChange(value !== null);
      });
    },
    clearAuth: () => {
      state.presented = null;
    },
    watchQuery: () => ({
      onUpdate: () => () => undefined,
      localQueryResult: () => undefined,
      journal: () => undefined,
    }),
    mutation: vi.fn(async () => null),
  };
  return { state, client: client as unknown as ConvexReactClient };
}

let actions: ReturnType<typeof useAuthActions>;
let mounts = 0;
function Probe() {
  const current = useAuthActions();
  useEffect(() => {
    actions = current;
  }, [current]);
  return <input aria-label="campo" ref={(node) => void (node && mounts++)} />;
}

async function openWith(path: string) {
  window.history.replaceState(null, "", path);
  const { state, client } = fakeClient();
  // `act` assíncrono: a biblioteca lê a sessão guardada antes de aceitar uma nova.
  await act(async () => {
    render(
      <SessionProvider client={client}>
        <Probe />
      </SessionProvider>,
    );
  });
  await act(async () => actions.setSession(bundle(token("sessao-1"))));
  await waitFor(() => expect(state.presented).toBe(token("sessao-1")));
  return state;
}

describe("SessionProvider", () => {
  beforeEach(() => {
    vi.spyOn(Date, "now").mockReturnValue(1_800_000_000_000);
    localStorage.clear();
    mounts = 0;
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("entrar de novo com uma sessão já aberta: a conexão passa a usar a sessão nova", async () => {
    const state = await openWith("/login?auth_request=req-1");
    await act(async () => actions.setSession(bundle(token("sessao-2"))));
    await waitFor(() => expect(state.presented).toBe(token("sessao-2")));
  });

  it("renovar o token da mesma sessão não remonta a tela", async () => {
    await openWith("/login");
    const before = mounts;
    await act(async () => actions.setSession(bundle(token("sessao-1", 2))));
    expect(mounts).toBe(before);
  });

  it("fora do login não remonta a tela (não perde o que a pessoa digitou)", async () => {
    await openWith("/admin/users");
    const before = mounts;
    await act(async () => actions.setSession(bundle(token("sessao-2"))));
    expect(mounts).toBe(before);
  });
});
