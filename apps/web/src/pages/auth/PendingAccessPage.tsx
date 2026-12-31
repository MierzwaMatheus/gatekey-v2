import { useAuthActions } from "@convex-dev/auth/react";
import { AuthShell, Button } from "@gatekey/ui";
import { useConvexAuth, useQuery } from "convex/react";
import { Clock } from "lucide-react";
import { Link, useParams } from "react-router";
import { AuthLoading } from "../../components/AuthLoading";
import { api } from "../../lib/convexApi";

export function PendingAccessPage() {
  const { slug } = useParams<{ slug: string }>();
  const { isAuthenticated } = useConvexAuth();
  const { signOut } = useAuthActions();

  const tenantInfo = useQuery(api.oidc.authorize.getPublicTenantBranding, slug ? { slug } : "skip");

  if (slug && tenantInfo === undefined) return <AuthLoading />;

  return (
    <AuthShell
      tenant={tenantInfo?.branding}
      title="Acesso pendente"
      subtitle="Sua conta ainda aguarda liberação para este aplicativo."
    >
      <div className="grid gap-5">
        <div className="flex items-start gap-3 rounded-lg border border-amber-400/30 bg-amber-400/10 p-4 text-sm">
          <Clock className="mt-0.5 h-5 w-5 shrink-0 text-amber-300" />
          <div className="grid gap-1">
            <p className="font-medium text-gk-fg-strong">Solicitação aguardando aprovação</p>
            <p className="text-xs text-gk-muted">
              Um administrador precisa atribuir seu perfil de acesso antes que você possa entrar.
              Tente novamente após a aprovação.
            </p>
          </div>
        </div>

        <div className="grid gap-2">
          {isAuthenticated ? (
            <Button
              type="button"
              variant="outline"
              onClick={() => void signOut()}
              className="w-full"
            >
              Sair desta conta
            </Button>
          ) : null}
          <Link to="/login" className="w-full">
            <Button variant="ghost" className="w-full">
              Ir para o login
            </Button>
          </Link>
        </div>
      </div>
    </AuthShell>
  );
}
