import { AuthShell, Button } from "@gatekey/ui";
import { useAction, useQuery } from "convex/react";
import { Bot, Check } from "lucide-react";
import { useState } from "react";
import { useLocation } from "react-router";
import { ProtectedRoute } from "../../components/ProtectedRoute";
import { api } from "../../lib/convexApi";

type ConnectPageProps = {
  /** Para onde mandar o navegador ao terminar (padrão: `window.location.assign`). */
  onRedirect?: (url: string) => void;
};

/**
 * Consentimento do MCP do root: um agente (Claude Code, Claude.ai…) pede para agir em nome do
 * usuário logado. Só depois de "Permitir" o componente @convex-dev/mcp emite o código ao agente.
 */
export function ConnectPage({ onRedirect }: ConnectPageProps) {
  return (
    <ProtectedRoute>
      <ConnectDecision onRedirect={onRedirect ?? ((url) => window.location.assign(url))} />
    </ProtectedRoute>
  );
}

function ConnectDecision({ onRedirect }: { onRedirect: (url: string) => void }) {
  const location = useLocation();
  const requestId = new URLSearchParams(location.search).get("request")?.trim() ?? "";
  const liveRequest = useQuery(api.mcp.getAuthRequest, requestId ? { requestId } : "skip");
  const session = useQuery(api.auth.getCurrentSession, {});
  const authorize = useAction(api.mcp.authorize);
  const [pending, setPending] = useState(false);
  // Cópia do pedido em decisão: ele deixa de estar "pending" antes de a resposta chegar.
  const [deciding, setDeciding] = useState<typeof liveRequest>(undefined);
  const request = deciding ?? liveRequest;
  const [error, setError] = useState<string | null>(null);

  if (requestId && request === undefined) {
    return (
      <AuthShell title="Conectar agente">
        <p className="text-sm text-gk-muted">Carregando pedido...</p>
      </AuthShell>
    );
  }

  if (!requestId || !request || request.status !== "pending") {
    return (
      <AuthShell title="Conectar agente">
        <p className="text-sm text-gk-danger">
          Pedido de conexão inválido ou expirado. Inicie a conexão de novo pelo agente.
        </p>
      </AuthShell>
    );
  }

  if (session?.temporaryUntil !== undefined) {
    return (
      <AuthShell title="Conectar agente">
        <p className="text-sm text-gk-muted">
          Esta é uma sessão temporária. Conecte o agente no seu computador, com uma sessão normal.
        </p>
      </AuthShell>
    );
  }

  const decide = async (approve: boolean) => {
    setPending(true);
    setDeciding(request);
    setError(null);
    try {
      const { redirectUrl } = await authorize({ requestId, approve });
      onRedirect(redirectUrl);
    } catch {
      setError("Não foi possível concluir. Tente conectar de novo pelo agente.");
      setPending(false);
      setDeciding(undefined);
    }
  };

  return (
    <AuthShell
      title="Conectar agente"
      subtitle="Um agente de IA quer acessar o GateKey em seu nome."
    >
      <div className="grid gap-5">
        <div className="flex items-center gap-3 rounded-lg border border-white/10 bg-black/30 p-3">
          <Bot className="h-6 w-6 shrink-0 text-[var(--gk-brand-color,#b670f8)]" />
          <div className="min-w-0">
            <p className="font-medium text-gk-fg-strong">{request.clientName}</p>
            <p className="truncate font-mono text-xs text-gk-muted">{request.redirectUri}</p>
          </div>
        </div>

        <div className="grid gap-2">
          <p className="font-mono text-[10px] uppercase tracking-wider text-gk-muted">
            Este agente poderá
          </p>
          <ul className="grid gap-2">
            {request.scopes.map((scope) => (
              <li
                key={scope.name}
                className="flex items-start gap-2 rounded-md border border-white/10 p-2 text-sm"
              >
                <Check className="mt-0.5 h-4 w-4 shrink-0 text-gk-lime" />
                <span>{scope.description}</span>
              </li>
            ))}
          </ul>
          <p className="text-xs text-gk-muted">
            Ele age com as suas permissões e tudo fica no audit log. Você pode desconectar quando
            quiser.
          </p>
        </div>

        {error ? <p className="text-sm text-gk-danger">{error}</p> : null}

        <div className="grid grid-cols-2 gap-3">
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            onClick={() => void decide(false)}
          >
            Recusar
          </Button>
          <Button type="button" disabled={pending} onClick={() => void decide(true)}>
            Permitir
          </Button>
        </div>
      </div>
    </AuthShell>
  );
}
