import { ConvexAuthProvider, useAuthToken } from "@convex-dev/auth/react";
import type { ConvexReactClient } from "convex/react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { api } from "../lib/convexApi";

/** O `sub` do token é o id da sessão: não muda quando o token só é renovado. */
function sessionIdOf(token: string | null): string | null {
  const payload = token?.split(".")[1];
  if (!payload) return null;
  try {
    const { sub } = JSON.parse(atob(payload.replace(/-/g, "+").replace(/_/g, "/"))) as {
      sub?: unknown;
    };
    return typeof sub === "string" ? sub : null;
  } catch {
    return null;
  }
}

function SessionSwapWatcher({ onSwap }: { onSwap: () => void }) {
  const sessionId = sessionIdOf(useAuthToken());
  const previous = useRef(sessionId);
  useEffect(() => {
    const swapped =
      previous.current !== null && sessionId !== null && previous.current !== sessionId;
    previous.current = sessionId;
    // Só no login: em outras telas (troca feita em outra aba) remontar perderia o que foi digitado.
    if (swapped && window.location.pathname === "/login") onSwap();
  }, [sessionId, onSwap]);
  return null;
}

/**
 * Entrar de novo com uma sessão já aberta (app com `prompt=login`) troca o token, mas a conexão com
 * o servidor só se reapresenta quando "está logado" muda, e aqui continua logado. Ela seguia com a
 * sessão antiga e o login ficava parado até recarregar a página. Remontar refaz a apresentação.
 */
export function SessionProvider({
  client,
  children,
}: {
  client: ConvexReactClient;
  children: ReactNode;
}) {
  const [generation, setGeneration] = useState(0);
  const [onSwap] = useState(() => () => setGeneration((n) => n + 1));
  return (
    <ConvexAuthProvider
      key={generation}
      client={client}
      api={{
        refreshSession: api.auth.refreshSession,
        signOut: api.auth.signOut,
        isAuthenticated: api.auth.isAuthenticated,
      }}
    >
      <SessionSwapWatcher onSwap={onSwap} />
      {children}
    </ConvexAuthProvider>
  );
}
