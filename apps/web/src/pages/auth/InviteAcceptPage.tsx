import { AuthShell, Button } from "@gatekey/ui";
import { useConvexAuth, useMutation, useQuery } from "convex/react";
import { CheckCircle2, ExternalLink, MailOpen } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { formatError } from "../admin/adminUtils";
import { api } from "../../lib/convexApi";

/** Token do convite guardado para voltar a esta página depois de criar a conta. */
export const PENDING_INVITE_KEY = "gk.pendingInvite";

type AcceptedApp = { clientId: string; name: string; url: string | null };

/** Página do link do e-mail de convite: entra ou cria a conta e aceita. */
export function InviteAcceptPage() {
  const [params] = useSearchParams();
  const token = params.get("token")?.trim() ?? "";
  const { isAuthenticated, isLoading } = useConvexAuth();
  const invite = useQuery(api.tenantInvites.getByToken, token ? { token } : "skip");
  const accept = useMutation(api.tenantInvites.accept);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [apps, setApps] = useState<AcceptedApp[] | null>(null);

  useEffect(() => {
    if (token && !isAuthenticated) localStorage.setItem(PENDING_INVITE_KEY, token);
  }, [token, isAuthenticated]);

  const here = `/convite?token=${encodeURIComponent(token)}`;

  if (!token || invite === null) {
    return (
      <AuthShell title="Convite inválido" subtitle="Este link de convite não existe.">
        <Link to="/login" className="text-sm text-gk-accent underline">
          Ir para o login
        </Link>
      </AuthShell>
    );
  }
  if (invite === undefined || isLoading) {
    return <AuthShell title="Convite">Carregando…</AuthShell>;
  }

  if (apps) {
    return (
      <AuthShell
        title="Convite aceito"
        subtitle={
          invite.presentation
            ? `Seu acesso a ${invite.presentation.sender} está pronto.`
            : `Você agora faz parte de ${invite.tenantName}.`
        }
      >
        <div className="grid gap-3">
          <p className="flex items-center gap-2 text-sm text-gk-lime">
            <CheckCircle2 className="h-4 w-4" /> Acessos liberados.
          </p>
          {apps.length === 0 ? (
            <p className="text-sm text-gk-muted">
              Nenhum app foi liberado ainda. Quem te convidou ainda vai configurar.
            </p>
          ) : (
            <ul className="grid gap-2">
              {apps.map((a) => (
                <li key={a.clientId}>
                  {a.url ? (
                    <a
                      href={a.url}
                      className="flex items-center justify-between rounded-md border border-white/10 px-3 py-2 hover:bg-white/5"
                    >
                      {a.name} <ExternalLink className="h-4 w-4" />
                    </a>
                  ) : (
                    <span className="block rounded-md border border-white/10 px-3 py-2">
                      {a.name}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </AuthShell>
    );
  }

  if (invite.status !== "pending") {
    const text =
      invite.status === "accepted"
        ? "Este convite já foi aceito."
        : invite.status === "expired"
          ? "Este convite venceu. Peça um novo a quem te convidou."
          : "Este convite foi cancelado.";
    return (
      <AuthShell title="Convite indisponível" subtitle={text}>
        <Link to="/login" className="text-sm text-gk-accent underline">
          Ir para o login
        </Link>
      </AuthShell>
    );
  }

  return (
    <AuthShell
      title={
        invite.presentation
          ? `${invite.presentation.sender} te convidou`
          : `Convite para ${invite.tenantName}`
      }
      subtitle={
        invite.presentation
          ? `Para ${invite.presentation.purpose}. Enviado para ${invite.email}.`
          : `Enviado para ${invite.email}.`
      }
    >
      <div className="grid gap-4">
        <p className="flex items-start gap-2 text-sm text-gk-muted">
          <MailOpen className="mt-0.5 h-4 w-4 shrink-0" />
          Entre ou crie sua conta com este e-mail para aceitar. Seus acessos já estão prontos.
        </p>
        {isAuthenticated ? (
          <Button
            type="button"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              setError(null);
              try {
                const res = await accept({ token });
                localStorage.removeItem(PENDING_INVITE_KEY);
                setApps(res.apps);
              } catch (err) {
                setError(formatError(err));
              } finally {
                setBusy(false);
              }
            }}
          >
            Aceitar convite
          </Button>
        ) : (
          <div className="grid gap-2">
            <Link
              to="/cadastro"
              className="rounded-md bg-gk-accent px-4 py-2 text-center text-sm font-medium text-black"
            >
              Criar conta
            </Link>
            <Link
              to={`/login?from=${encodeURIComponent(here)}`}
              className="rounded-md border border-white/15 px-4 py-2 text-center text-sm"
            >
              Já tenho conta
            </Link>
          </div>
        )}
        {error ? <p className="text-sm text-red-300">{error}</p> : null}
      </div>
    </AuthShell>
  );
}
