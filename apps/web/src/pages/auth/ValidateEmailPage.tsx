import { useCompleteSignUpWithEmailPassword } from "@convex-dev/auth/methods/email-password/react";
import { AuthShell, Button } from "@gatekey/ui";
import { CheckCircle2 } from "lucide-react";
import { Link, Navigate, useSearchParams } from "react-router";
import { formatAuthError } from "../../lib/authErrors";
import { PENDING_INVITE_KEY } from "./InviteAcceptPage";
import { AuthLoading } from "../../components/AuthLoading";
import { useAppBrand } from "../../lib/appBrand";
import { api } from "../../lib/convexApi";
import { readPendingAuthRequest } from "../../lib/oidcFlow";

function ValidateEmailInner({ emailCode }: { emailCode: string }) {
  const brand = useAppBrand({ fromEmail: true });
  const shell = { tenant: brand?.tenant, loginPage: brand?.loginPage, titleOnMobile: true };
  const state = useCompleteSignUpWithEmailPassword(api.auth, { emailCode });
  const pendingAuth = readPendingAuthRequest();

  if (!brand) return <AuthLoading />;

  if (state.status === "loading") {
    return (
      <AuthShell {...shell} title="Validando e-mail">
        <p className="text-sm text-gk-muted">Confirmando seu endereço de e-mail...</p>
      </AuthShell>
    );
  }

  if (state.status === "error") {
    return (
      <AuthShell {...shell} title="Link inválido">
        <div className="grid gap-4">
          <p
            role="alert"
            className="rounded border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-300"
          >
            {formatAuthError(state.userError)}
          </p>
          <Link to="/cadastro" className="w-full">
            <Button variant="outline" className="w-full">
              Voltar para o cadastro
            </Button>
          </Link>
        </div>
      </AuthShell>
    );
  }

  if (pendingAuth) {
    const query = `?auth_request=${encodeURIComponent(pendingAuth.requestId)}${
      pendingAuth.tenant ? `&tenant=${encodeURIComponent(pendingAuth.tenant)}` : ""
    }`;
    return <Navigate to={`/login${query}`} replace />;
  }

  const pendingInvite = localStorage.getItem(PENDING_INVITE_KEY);
  if (pendingInvite) {
    return <Navigate to={`/convite?token=${encodeURIComponent(pendingInvite)}`} replace />;
  }

  return (
    <AuthShell {...shell} title="E-mail verificado">
      <div className="grid gap-4">
        <div className="flex items-start gap-3 rounded-lg border border-gk-lime/30 bg-gk-lime/10 p-4 text-sm">
          <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-gk-lime" />
          <p className="text-gk-fg-strong">Sua conta foi confirmada e você já está conectado.</p>
        </div>
        <Link to="/admin" className="w-full">
          <Button className="w-full">Continuar</Button>
        </Link>
      </div>
    </AuthShell>
  );
}

export function ValidateEmailPage() {
  const brand = useAppBrand({ fromEmail: true });
  const shell = { tenant: brand?.tenant, loginPage: brand?.loginPage, titleOnMobile: true };
  const [searchParams] = useSearchParams();
  const emailCode = searchParams.get("code")?.trim() ?? "";

  if (!brand) return <AuthLoading />;

  if (!emailCode) {
    return (
      <AuthShell {...shell} title="Código ausente">
        <div className="grid gap-4">
          <p
            role="alert"
            className="rounded border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-300"
          >
            O link de verificação está incompleto. Solicite um novo cadastro.
          </p>
          <Link to="/login" className="w-full">
            <Button variant="outline" className="w-full">
              Ir para o login
            </Button>
          </Link>
        </div>
      </AuthShell>
    );
  }

  return <ValidateEmailInner emailCode={emailCode} />;
}
