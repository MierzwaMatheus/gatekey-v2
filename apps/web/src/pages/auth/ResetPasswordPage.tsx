import {
  useCompletePasswordRecovery,
  useStartPasswordRecovery,
} from "@convex-dev/auth/methods/email-password/react";
import { AuthShell, Button, Input, Label } from "@gatekey/ui";
import { MailCheck } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Link, Navigate, useLocation, useSearchParams } from "react-router";
import { formatAuthError } from "../../lib/authErrors";
import { AuthLoading } from "../../components/AuthLoading";
import { useAppBrand } from "../../lib/appBrand";
import { api } from "../../lib/convexApi";
import { readPendingAuthRequest } from "../../lib/oidcFlow";
import { convexUrl } from "../../lib/convexUrl";
import { adoptLinkSecret } from "../../lib/linkSecret";

function RequestPasswordReset() {
  const brand = useAppBrand();
  const shell = { tenant: brand?.tenant, loginPage: brand?.loginPage, titleOnMobile: true };
  const location = useLocation();
  const { startPasswordRecovery, pending } = useStartPasswordRecovery(api.auth);

  const [email, setEmail] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    const result = await startPasswordRecovery({ email: email.trim() });
    if (result.success) {
      setSentTo(result.sentTo);
      return;
    }
    setError(formatAuthError(result.userError));
  }

  if (!brand) return <AuthLoading />;

  if (sentTo) {
    return (
      <AuthShell
        {...shell}
        title="Link enviado"
        subtitle="Confira sua caixa de entrada para redefinir a senha."
      >
        <div className="grid gap-4">
          <div className="flex items-start gap-3 rounded-lg border border-gk-lime/30 bg-gk-lime/10 p-4 text-sm">
            <MailCheck className="mt-0.5 h-5 w-5 shrink-0 text-gk-lime" />
            <div className="grid gap-1">
              <p className="font-medium text-gk-fg-strong">Enviamos um link para {sentTo}</p>
              <p className="text-xs text-gk-muted">
                Abra o link neste mesmo navegador para escolher sua nova senha.
              </p>
            </div>
          </div>

          <Link
            to={`/login${location.search}`}
            className="text-center text-xs text-gk-muted underline-offset-4 hover:text-gk-fg-strong hover:underline"
          >
            Voltar para o login
          </Link>
        </div>
      </AuthShell>
    );
  }

  return (
    <AuthShell
      {...shell}
      title="Recuperar senha"
      subtitle="Informe seu e-mail para receber um link de redefinição."
    >
      <form onSubmit={handleSubmit} className="grid gap-4">
        <div className="grid gap-1.5">
          <Label htmlFor="reset-email">E-mail</Label>
          <Input
            id="reset-email"
            type="email"
            autoComplete="username"
            required
            placeholder="voce@mmlo.app"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            disabled={pending}
          />
        </div>

        {error ? (
          <p
            role="alert"
            className="rounded border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-300"
          >
            {error}
          </p>
        ) : null}

        <Button type="submit" disabled={pending} className="w-full">
          {pending ? "Enviando..." : "Enviar link"}
        </Button>

        <Link
          to={`/login${location.search}`}
          className="text-center text-xs text-gk-muted underline-offset-4 hover:text-gk-fg-strong hover:underline"
        >
          Voltar para o login
        </Link>
      </form>
    </AuthShell>
  );
}

function CompletePasswordReset({ emailCode }: { emailCode: string }) {
  const brand = useAppBrand({ fromEmail: true });
  const shell = { tenant: brand?.tenant, loginPage: brand?.loginPage, titleOnMobile: true };
  const state = useCompletePasswordRecovery(api.auth, { emailCode });
  const pendingAuth = readPendingAuthRequest();

  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState<string | null>(null);

  if (!brand) return <AuthLoading />;

  if (state.status === "loading") {
    return (
      <AuthShell {...shell} title="Redefinir senha">
        <p className="text-sm text-gk-muted">Validando link de recuperação...</p>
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
          <Link to="/reset-password" className="w-full">
            <Button variant="outline" className="w-full">
              Solicitar novo link
            </Button>
          </Link>
        </div>
      </AuthShell>
    );
  }

  if (state.status === "complete") {
    if (pendingAuth) {
      const query = `?auth_request=${encodeURIComponent(pendingAuth.requestId)}${
        pendingAuth.tenant ? `&tenant=${encodeURIComponent(pendingAuth.tenant)}` : ""
      }`;
      return <Navigate to={`/login${query}`} replace />;
    }
    return <Navigate to="/admin" replace />;
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    if (state.status !== "ready") return;
    if (newPassword !== confirmPassword) {
      setError("As senhas não coincidem.");
      return;
    }

    const result = await state.completePasswordRecovery({ newPassword });
    if (result.status !== "complete") {
      setError(formatAuthError(result.userError));
    }
  }

  return (
    <AuthShell {...shell} title="Nova senha" subtitle="Escolha uma nova senha para sua conta.">
      <form onSubmit={handleSubmit} className="grid gap-4">
        <div className="grid gap-1.5">
          <Label htmlFor="reset-new-password">Nova senha</Label>
          <Input
            id="reset-new-password"
            type="password"
            autoComplete="new-password"
            required
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            disabled={state.pending}
          />
        </div>

        <div className="grid gap-1.5">
          <Label htmlFor="reset-confirm-password">Confirmar nova senha</Label>
          <Input
            id="reset-confirm-password"
            type="password"
            autoComplete="new-password"
            required
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            disabled={state.pending}
          />
        </div>

        {error ? (
          <p
            role="alert"
            className="rounded border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-300"
          >
            {error}
          </p>
        ) : null}

        <Button type="submit" disabled={state.pending} className="w-full">
          {state.pending ? "Salvando..." : "Redefinir senha"}
        </Button>
      </form>
    </AuthShell>
  );
}

export function ResetPasswordPage() {
  const [searchParams] = useSearchParams();
  const emailCode = searchParams.get("code")?.trim() ?? "";

  // Link enviado pelo painel: a chave vem no próprio link. Guarda e tira da barra de endereço.
  useState(() => {
    if (adoptLinkSecret(window.location.hash, convexUrl, window.localStorage)) {
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
    }
    return true;
  });

  if (!emailCode) {
    return <RequestPasswordReset />;
  }

  return <CompletePasswordReset emailCode={emailCode} />;
}
