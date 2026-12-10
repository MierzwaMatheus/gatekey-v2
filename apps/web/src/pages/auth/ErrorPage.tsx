import { AuthShell, Button } from "@gatekey/ui";
import { useQuery } from "convex/react";
import { AlertTriangle } from "lucide-react";
import { Link, useSearchParams } from "react-router";
import { api } from "../../lib/convexApi";

type ErrorDescriptor = {
  title: string;
  description: string;
};

function describeError(code: string, rawDescription?: string): ErrorDescriptor {
  switch (code) {
    case "client_invalido":
    case "unauthorized_client":
      return {
        title: "Aplicativo inválido ou desativado",
        description:
          rawDescription ||
          "O aplicativo solicitado não foi encontrado ou está temporariamente desativado.",
      };
    case "redirect_invalido":
      return {
        title: "Endereço de redirecionamento inválido",
        description:
          rawDescription ||
          "A URL de retorno informada não corresponde às URLs autorizadas para este aplicativo.",
      };
    case "access_denied":
      return {
        title: "Acesso negado",
        description:
          rawDescription ||
          "Você não possui permissão para acessar este aplicativo ou a autorização foi recusada.",
      };
    case "invalid_request":
    default:
      return {
        title: "Solicitação inválida ou expirada",
        description:
          rawDescription ||
          "Esta solicitação de login não é mais válida ou já expirou. Volte ao aplicativo e inicie o login novamente.",
      };
  }
}

export function ErrorPage() {
  const [searchParams] = useSearchParams();
  const code = searchParams.get("code") ?? searchParams.get("error") ?? "invalid_request";
  const rawDescription =
    searchParams.get("error_description") ?? searchParams.get("message") ?? undefined;
  const tenantSlug = searchParams.get("tenant")?.trim() ?? undefined;

  const tenantInfo = useQuery(
    api.oidc.authorize.getPublicTenantBranding,
    tenantSlug ? { slug: tenantSlug } : "skip",
  );

  const info = describeError(code, rawDescription);

  return (
    <AuthShell tenant={tenantInfo?.branding} title="Não foi possível continuar">
      <div className="grid gap-5">
        <div className="flex items-start gap-3 rounded-lg border border-red-500/35 bg-red-500/10 p-4 text-sm">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-red-300" />
          <div className="grid gap-1">
            <p className="font-medium text-gk-fg-strong">{info.title}</p>
            <p className="text-xs text-gk-muted">{info.description}</p>
          </div>
        </div>

        <Link to="/login" className="w-full">
          <Button variant="outline" className="w-full">
            Voltar para o login
          </Button>
        </Link>
      </div>
    </AuthShell>
  );
}
