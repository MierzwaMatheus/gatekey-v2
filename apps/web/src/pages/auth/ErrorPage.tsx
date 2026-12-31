import { AuthShell, Button } from "@gatekey/ui";
import { useQuery } from "convex/react";
import { AlertTriangle } from "lucide-react";
import { Link, useSearchParams } from "react-router";
import { AuthLoading } from "../../components/AuthLoading";
import { api } from "../../lib/convexApi";
import { describeAccessDenied, describeOidcError } from "../../lib/friendlyErrors";

type ErrorDescriptor = {
  title: string;
  message: string;
  code: string;
};

const ACCESS_TITLES: Record<string, string> = {
  SUSPENDED: "Acesso suspenso",
  USER_BLOCKED: "Acesso suspenso",
  CLIENT_DISABLED: "Aplicativo desativado",
};

const OIDC_TITLES: Record<string, string> = {
  client_invalido: "Aplicativo inválido ou desativado",
  unauthorized_client: "Aplicativo inválido ou desativado",
  redirect_invalido: "Endereço de redirecionamento inválido",
  access_denied: "Acesso negado",
  login_required: "Sessão expirada",
};

/** Texto vem sempre do mapa central; a descrição técnica do servidor não aparece. */
function describePageError(code: string, appName?: string): ErrorDescriptor {
  const { message } = describeOidcError(code, appName);
  return {
    title: OIDC_TITLES[code] ?? "Solicitação inválida ou expirada",
    message,
    code,
  };
}

export function ErrorPage() {
  const [searchParams] = useSearchParams();
  const code = searchParams.get("code") ?? searchParams.get("error") ?? "invalid_request";
  const tenantSlug = searchParams.get("tenant")?.trim() ?? undefined;
  const authRequestId = searchParams.get("auth_request")?.trim() ?? undefined;

  const tenantInfo = useQuery(
    api.oidc.authorize.getPublicTenantBranding,
    tenantSlug ? { slug: tenantSlug } : "skip",
  );
  const denied = useQuery(
    api.oidc.authorize.getDeniedAuthRequest,
    authRequestId ? { requestId: authRequestId } : "skip",
  );

  // Espera o motivo real e a marca: antes disso a tela mostraria "expirado" com a cara do GateKey.
  if (authRequestId && denied === undefined) return <AuthLoading />;
  if (!denied && tenantSlug && tenantInfo === undefined) return <AuthLoading />;

  let info: ErrorDescriptor;
  if (denied) {
    const d = describeAccessDenied(denied.reason, denied.appName);
    info = {
      title: ACCESS_TITLES[denied.reason] ?? "Acesso negado",
      message: d.message,
      code: denied.reason,
    };
  } else {
    info = describePageError(code);
  }

  return (
    <AuthShell
      tenant={denied?.branding ?? tenantInfo?.branding}
      loginPage={denied?.loginPage}
      title="Não foi possível continuar"
    >
      <div className="grid gap-5">
        <div className="flex items-start gap-3 rounded-lg border border-red-500/35 bg-red-500/10 p-4 text-sm">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-red-300" />
          <div className="grid gap-1">
            <p className="font-medium text-gk-fg-strong">{info.title}</p>
            <p className="text-xs text-gk-muted">{info.message}</p>
            <p className="mt-1 text-[11px] text-gk-muted/70">código: {info.code}</p>
          </div>
        </div>

        {denied ? (
          <a href={denied.returnUrl} className="w-full">
            <Button className="w-full">Voltar ao aplicativo</Button>
          </a>
        ) : null}

        <Link to="/login" className="w-full">
          <Button variant="outline" className="w-full">
            Voltar para o login
          </Button>
        </Link>
      </div>
    </AuthShell>
  );
}
