import { useSignInWithGoogle } from "@convex-dev/auth/methods/google/react";
import { Button, HudPanel, SectionTitle } from "@gatekey/ui";
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { api } from "../../lib/convexApi";
import { friendlyError } from "../../lib/friendlyErrors";

/** Conta Google ligada (#28): mostra o e-mail e permite conectar ou desconectar. */
export function GoogleSection({ enabled }: { enabled: boolean }) {
  const status = useQuery(api.account.google.status, enabled ? {} : "skip");
  const disconnect = useMutation(api.account.google.disconnect);
  const allowConnect = useMutation(api.account.google.allowConnect);
  const { signIn } = useSignInWithGoogle(api.auth);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleDisconnect() {
    setError(null);
    setBusy(true);
    try {
      await disconnect({});
    } catch (err) {
      setError(friendlyError(err, { fallback: "Não foi possível desconectar o Google." }).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleConnect() {
    setError(null);
    setBusy(true);
    try {
      await allowConnect({});
      const result = await signIn({ redirectTo: window.location.href });
      if (result.status !== "redirect") {
        setError("Não foi possível abrir o login do Google.");
        setBusy(false);
      }
    } catch (err) {
      setError(friendlyError(err, { fallback: "Não foi possível conectar o Google." }).message);
      setBusy(false);
    }
  }

  return (
    <HudPanel className="grid gap-4 p-6">
      <div className="grid gap-1">
        <SectionTitle>Google</SectionTitle>
        <p className="text-xs text-gk-muted">
          Entrar com Google nos apps que aceitam. O painel de administração sempre pede senha ou
          passkey.
        </p>
      </div>

      {status === undefined ? (
        <p className="text-sm text-gk-muted">Carregando...</p>
      ) : status.connected ? (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-gk-fg-strong">
            Conectado como <strong>{status.email}</strong>
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy || !status.canDisconnect}
            onClick={() => void handleDisconnect()}
          >
            Desconectar
          </Button>
        </div>
      ) : (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-gk-muted">
            Não conectado. Ao conectar, você volta para cá já logado pelo Google.
          </p>
          <Button type="button" size="sm" disabled={busy} onClick={() => void handleConnect()}>
            Conectar
          </Button>
        </div>
      )}

      {status?.connected && !status.canDisconnect ? (
        <p className="text-xs text-gk-muted">
          O Google é o único jeito de entrar nesta conta. Cadastre uma passkey para poder
          desconectar.
        </p>
      ) : null}

      {error ? (
        <p
          role="alert"
          className="rounded border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-300"
        >
          {error}
        </p>
      ) : null}
    </HudPanel>
  );
}
