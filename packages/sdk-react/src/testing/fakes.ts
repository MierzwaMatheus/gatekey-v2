// Dublês para testes: GateKeyClient autenticado e conexão em tempo real em memória.
import { EMPTY_ACCESS } from "../access";
import type { GateKeyClient, GateKeySnapshot } from "../client";
import type { GateKeyRealtimeClient } from "../realtime";

export function fakeGateKeyClient(
  token: string | null = "tok_1",
  user: GateKeySnapshot["user"] = { sub: "u1", email: "ana@mmlo.app", name: "Ana", claims: {} },
) {
  let snapshot: GateKeySnapshot = {
    status: token ? "authenticated" : "unauthenticated",
    user: token ? user : null,
    accessToken: token,
    idToken: null,
    expiresAt: null,
    access: EMPTY_ACCESS,
    error: null,
  };
  const listeners = new Set<() => void>();
  const logout = async () => {};
  const client = {
    getSnapshot: () => snapshot,
    subscribe: (l: () => void) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    attachWindowListeners: () => () => {},
    dispose: () => {},
    initialize: async () => {},
    getAccessToken: async () => snapshot.accessToken,
    login: async () => {},
    logout,
    refresh: async () => snapshot.accessToken,
    notifyUnauthorized: async () => snapshot.accessToken,
    fetchWithAuth: async () => new Response(null),
  };
  return {
    client: client as unknown as GateKeyClient,
    raw: client,
    setToken(next: string) {
      snapshot = { ...snapshot, accessToken: next };
      for (const l of listeners) l();
    },
  };
}

type Sub = {
  name: string;
  args: Record<string, unknown>;
  cb: (v: unknown) => void;
  onError?: (e: Error) => void;
};

/** Conexão Convex falsa: `push` simula o servidor empurrando um valor novo (tempo real). */
export class FakeRealtime implements GateKeyRealtimeClient {
  values = new Map<string, unknown>();
  subs = new Set<Sub>();
  calls: { name: string; args: Record<string, unknown> }[] = [];
  handlers: Record<string, (args: Record<string, unknown>) => unknown> = {};

  onUpdate(
    name: string,
    args: Record<string, unknown>,
    cb: (v: unknown) => void,
    onError?: (e: Error) => void,
  ) {
    const sub: Sub = { name, args, cb, onError };
    this.subs.add(sub);
    if (this.values.has(name)) {
      const value = this.values.get(name);
      queueMicrotask(() => {
        if (this.subs.has(sub)) cb(value);
      });
    }
    return () => {
      this.subs.delete(sub);
    };
  }

  push(name: string, value: unknown) {
    this.values.set(name, value);
    for (const s of this.subs) if (s.name === name) s.cb(value);
  }

  async mutation(name: string, args: Record<string, unknown>) {
    this.calls.push({ name, args });
    return this.handlers[name]?.(args);
  }

  callsTo(name: string) {
    return this.calls.filter((c) => c.name === name).map((c) => c.args);
  }
}
