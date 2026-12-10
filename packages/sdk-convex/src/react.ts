import { useGateKey } from "@gatekey/react";
import { Component, createElement, useCallback, useMemo, type ReactNode } from "react";

export type ConvexAuthFromGateKey = {
  isLoading: boolean;
  isAuthenticated: boolean;
  fetchAccessToken: (args: { forceRefreshToken: boolean }) => Promise<string | null>;
};

/**
 * Adaptador para `<ConvexProviderWithAuth client={convex} useAuth={useConvexAuthFromGateKey}>`.
 * O app mantém sua própria conexão/deployment Convex; o GateKey apenas emite e renova o JWT.
 */
export function useConvexAuthFromGateKey(): ConvexAuthFromGateKey {
  const { isLoading, isAuthenticated, getAccessToken } = useGateKey();

  const fetchAccessToken = useCallback(
    async ({ forceRefreshToken }: { forceRefreshToken: boolean }) => {
      return getAccessToken({ forceRefresh: forceRefreshToken });
    },
    [getAccessToken],
  );

  return useMemo(
    () => ({
      isLoading,
      isAuthenticated,
      fetchAccessToken,
    }),
    [isLoading, isAuthenticated, fetchAccessToken],
  );
}

const ACCESS_ERROR = /GateKeyAuthError: (Acesso revogado|Autenticação obrigatória)/;

/** `true` quando o servidor do app recusou a pessoa (acesso cortado ou sem login). */
export function isGateKeyAccessError(error: unknown): boolean {
  return error instanceof Error && ACCESS_ERROR.test(error.message);
}

type BoundaryProps = {
  children?: ReactNode;
  onAccessError: () => Promise<unknown>;
};

class AccessBoundary extends Component<BoundaryProps, { error: unknown }> {
  override state: { error: unknown } = { error: null };

  static getDerivedStateFromError(error: unknown) {
    return { error };
  }

  override componentDidCatch(error: unknown) {
    if (!isGateKeyAccessError(error)) return;
    // Renova à força: com o acesso cortado a renovação falha e o app volta à tela de entrada;
    // com o acesso só alterado, chega um token novo e o app segue.
    void this.props.onAccessError().finally(() => this.setState({ error: null }));
  }

  override render() {
    const { error } = this.state;
    if (error && !isGateKeyAccessError(error)) throw error;
    if (error) return null;
    return this.props.children;
  }
}

/**
 * Envolve o app (dentro do `ConvexProviderWithAuth`). Quando uma query ou mutation é recusada
 * porque o acesso foi cortado (back-channel logout, suspensão), o app volta à tela de entrada
 * com a mensagem do GateKey, em vez de quebrar a tela.
 */
export function GateKeyAccessBoundary({ children }: { children: ReactNode }) {
  const { getAccessToken } = useGateKey();
  const onAccessError = useCallback(() => getAccessToken({ forceRefresh: true }), [getAccessToken]);
  return createElement(AccessBoundary, { onAccessError }, children);
}
