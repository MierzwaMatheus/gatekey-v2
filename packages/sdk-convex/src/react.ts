import { useGateKey } from "@gatekey/react";
import { useCallback, useMemo } from "react";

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
