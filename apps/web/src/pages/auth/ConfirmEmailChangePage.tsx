import { useCompleteChangeEmail } from "@convex-dev/auth/methods/email-password/react";
import { AuthShell, Button } from "@gatekey/ui";
import { CheckCircle2 } from "lucide-react";
import { Link, useSearchParams } from "react-router";
import { formatAuthError } from "../../lib/authErrors";
import { api } from "../../lib/convexApi";

function ConfirmEmailChangeInner({ emailCode }: { emailCode: string }) {
  const state = useCompleteChangeEmail(api.auth, { emailCode });

  if (state.status === "loading") {
    return (
      <AuthShell title="Alterando e-mail">
        <p className="text-sm text-gk-muted">Confirmando seu novo endereço de e-mail...</p>
      </AuthShell>
    );
  }

  if (state.status === "error") {
    return (
      <AuthShell title="Não foi possível alterar">
        <div className="grid gap-4">
          <p
            role="alert"
            className="rounded border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-300"
          >
            {formatAuthError(state.userError)}
          </p>
          <Link to="/conta" className="w-full">
            <Button variant="outline" className="w-full">
              Voltar para Minha conta
            </Button>
          </Link>
        </div>
      </AuthShell>
    );
  }

  return (
    <AuthShell title="E-mail alterado">
      <div className="grid gap-4">
        <div className="flex items-start gap-3 rounded-lg border border-gk-lime/30 bg-gk-lime/10 p-4 text-sm">
          <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-gk-lime" />
          <p className="text-gk-fg-strong">E-mail alterado com sucesso.</p>
        </div>
        <Link to="/conta" className="w-full">
          <Button className="w-full">Ir para Minha conta</Button>
        </Link>
      </div>
    </AuthShell>
  );
}

export function ConfirmEmailChangePage() {
  const [searchParams] = useSearchParams();
  const emailCode = searchParams.get("code")?.trim() ?? "";

  if (!emailCode) {
    return (
      <AuthShell title="Código ausente">
        <div className="grid gap-4">
          <p
            role="alert"
            className="rounded border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-300"
          >
            O link de confirmação de troca de e-mail está incompleto.
          </p>
          <Link to="/conta" className="w-full">
            <Button variant="outline" className="w-full">
              Ir para Minha conta
            </Button>
          </Link>
        </div>
      </AuthShell>
    );
  }

  return <ConfirmEmailChangeInner emailCode={emailCode} />;
}
