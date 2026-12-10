import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import {
  evaluateAccess,
  type CanOptions,
  type DimensionMatch,
  type GateKeyAccessSummary,
  type GateKeyGrant,
} from "./access";
import {
  GateKeyClient,
  type GateKeyClientConfig,
  type GateKeySnapshot,
  type GateKeyStatus,
  type GateKeyUser,
} from "./client";

export type GateKeyProviderProps = GateKeyClientConfig & {
  children: ReactNode;
  /** Instância opcional já criada (útil para testes ou compartilhamento fora do React). */
  client?: GateKeyClient;
};

type GateKeyContextValue = {
  client: GateKeyClient;
  snapshot: GateKeySnapshot;
};

const GateKeyContext = createContext<GateKeyContextValue | null>(null);

export function GateKeyProvider({
  children,
  client: externalClient,
  issuer,
  clientId,
  redirectUri,
  postLogoutRedirectUri,
  scopes,
  refreshBufferSeconds,
  refreshStorage,
  jwks,
  jwksResolver,
  fetch: customFetch,
  onNavigate,
}: GateKeyProviderProps) {
  const ownedClientRef = useRef<GateKeyClient | null>(null);
  const scopesKey = scopes?.join(" ") ?? "";

  const client = useMemo(() => {
    if (externalClient) return externalClient;
    ownedClientRef.current?.dispose();
    const created = new GateKeyClient({
      issuer,
      clientId,
      redirectUri,
      postLogoutRedirectUri,
      scopes: scopesKey ? scopesKey.split(" ") : undefined,
      refreshBufferSeconds,
      refreshStorage,
      jwks,
      jwksResolver,
      fetch: customFetch,
      onNavigate,
    });
    ownedClientRef.current = created;
    return created;
  }, [
    externalClient,
    issuer,
    clientId,
    redirectUri,
    postLogoutRedirectUri,
    scopesKey,
    refreshBufferSeconds,
    refreshStorage,
    jwks,
    jwksResolver,
    customFetch,
    onNavigate,
  ]);

  useEffect(() => {
    const detach = client.attachWindowListeners();

    if (!externalClient) {
      void client.initialize();
    }

    return () => {
      detach();
      if (!externalClient) {
        client.dispose();
        if (ownedClientRef.current === client) {
          ownedClientRef.current = null;
        }
      }
    };
  }, [client, externalClient]);

  const snapshot = useSyncExternalStore(client.subscribe, client.getSnapshot, client.getSnapshot);

  const value = useMemo<GateKeyContextValue>(() => ({ client, snapshot }), [client, snapshot]);

  return <GateKeyContext.Provider value={value}>{children}</GateKeyContext.Provider>;
}

function useGateKeyContext(): GateKeyContextValue {
  const ctx = useContext(GateKeyContext);
  if (!ctx) {
    throw new Error("useGateKey/useAccess deve ser usado dentro de <GateKeyProvider>.");
  }
  return ctx;
}

export type UseGateKeyResult = {
  status: GateKeyStatus;
  isLoading: boolean;
  isAuthenticated: boolean;
  user: GateKeyUser | null;
  accessToken: string | null;
  error: Error | null;
  login: (options?: { scope?: string; extraParams?: Record<string, string> }) => Promise<void>;
  logout: (options?: { postLogoutRedirectUri?: string; revoke?: boolean }) => Promise<void>;
  refresh: () => Promise<string | null>;
  getAccessToken: (options?: { forceRefresh?: boolean }) => Promise<string | null>;
  notifyUnauthorized: () => Promise<string | null>;
  fetchWithAuth: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
};

export function useGateKey(): UseGateKeyResult {
  const { client, snapshot } = useGateKeyContext();

  const login = useCallback(
    (options?: { scope?: string; extraParams?: Record<string, string> }) => client.login(options),
    [client],
  );
  const logout = useCallback(
    (options?: { postLogoutRedirectUri?: string; revoke?: boolean }) => client.logout(options),
    [client],
  );
  const refresh = useCallback(() => client.refresh(), [client]);
  const getAccessToken = useCallback(
    (options?: { forceRefresh?: boolean }) => client.getAccessToken(options),
    [client],
  );
  const notifyUnauthorized = useCallback(() => client.notifyUnauthorized(), [client]);
  const fetchWithAuth = useCallback(
    (input: RequestInfo | URL, init?: RequestInit) => client.fetchWithAuth(input, init),
    [client],
  );

  return useMemo(
    () => ({
      status: snapshot.status,
      isLoading: snapshot.status === "loading",
      isAuthenticated: snapshot.status === "authenticated",
      user: snapshot.user,
      accessToken: snapshot.accessToken,
      error: snapshot.error,
      login,
      logout,
      refresh,
      getAccessToken,
      notifyUnauthorized,
      fetchWithAuth,
    }),
    [snapshot, login, logout, refresh, getAccessToken, notifyUnauthorized, fetchWithAuth],
  );
}

export type UseAccessResult = {
  gv: number | null;
  access: GateKeyAccessSummary;
  roles: string[];
  grants: GateKeyGrant[];
  truncated: boolean;
  can: (profile?: string | null, options?: CanOptions) => boolean;
  hasRole: (role: string) => boolean;
  hasScope: (scope: string) => boolean;
  hasModifier: (modifier: string) => boolean;
};

export function useAccess(): UseAccessResult {
  const { snapshot } = useGateKeyContext();
  const parsed = snapshot.access;

  const can = useCallback(
    (profile?: string | null, options?: CanOptions) => evaluateAccess(parsed, profile, options),
    [parsed],
  );
  const hasRole = useCallback(
    (role: string) => parsed.roles.includes(role) || parsed.access.profiles.includes(role),
    [parsed],
  );
  const hasScope = useCallback(
    (scope: string) => parsed.access.scopes.includes(scope),
    [parsed],
  );
  const hasModifier = useCallback(
    (modifier: string) => parsed.access.modifiers.includes(modifier),
    [parsed],
  );

  return useMemo(
    () => ({
      gv: parsed.gv,
      access: parsed.access,
      roles: parsed.roles,
      grants: parsed.grants,
      truncated: parsed.truncated,
      can,
      hasRole,
      hasScope,
      hasModifier,
    }),
    [parsed, can, hasRole, hasScope, hasModifier],
  );
}

export type RequireAccessProps = {
  profile?: string;
  scope?: string;
  modifier?: string;
  dimension?: DimensionMatch;
  fallback?: ReactNode;
  loadingFallback?: ReactNode;
  children: ReactNode;
};

export function RequireAccess({
  profile,
  scope,
  modifier,
  dimension,
  fallback = null,
  loadingFallback = null,
  children,
}: RequireAccessProps) {
  const { status, isAuthenticated } = useGateKey();
  const { can } = useAccess();

  if (status === "loading") {
    return <>{loadingFallback}</>;
  }

  if (!isAuthenticated || !can(profile, { scope, modifier, dimension })) {
    return <>{fallback}</>;
  }

  return <>{children}</>;
}
