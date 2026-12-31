import { useSignUpWithEmailPassword } from "@convex-dev/auth/methods/email-password/react";
import { AuthShell, Button, Input, Label } from "@gatekey/ui";
import { MailCheck } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Link, useLocation } from "react-router";
import { formatAuthError } from "../../lib/authErrors";
import { AuthLoading } from "../../components/AuthLoading";
import { useAppBrand } from "../../lib/appBrand";
import { api } from "../../lib/convexApi";

export function SignUpPage() {
  const brand = useAppBrand();
  const shell = { tenant: brand?.tenant, loginPage: brand?.loginPage, titleOnMobile: true };
  const location = useLocation();
  const { signUp, pending } = useSignUpWithEmailPassword(api.auth);

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const preserveSearch = location.search;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

    if (password !== confirmPassword) {
      setError("As senhas não coincidem.");
      return;
    }

    const trimmedEmail = email.trim();
    const result = await signUp({ email: trimmedEmail, password });
    if (result.success) {
      setSentTo(trimmedEmail);
      return;
    }

    setError(formatAuthError(result.userError));
  }

  if (!brand) return <AuthLoading />;

  if (sentTo) {
    return (
      <AuthShell
        {...shell}
        title="Verifique seu e-mail"
        subtitle="Falta só confirmar o endereço para ativar sua conta."
      >
        <div className="grid gap-4 text-sm text-gk-fg">
          <div className="flex items-start gap-3 rounded-lg border border-gk-lime/30 bg-gk-lime/10 p-4">
            <MailCheck className="mt-0.5 h-5 w-5 shrink-0 text-gk-lime" />
            <div className="grid gap-1">
              <p className="font-medium text-gk-fg-strong">Link enviado para {sentTo}</p>
              <p className="text-xs text-gk-muted">
                Abra o link recebido neste mesmo navegador para validar seu e-mail e concluir o
                acesso.
              </p>
            </div>
          </div>

          <Link
            to={`/login${preserveSearch}`}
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
      title="Criar conta"
      subtitle={`Cadastre seu e-mail e senha para acessar ${brand.appName ?? "o GateKey"}.`}
    >
      <form onSubmit={handleSubmit} className="grid gap-4">
        <div className="grid gap-1.5">
          <Label htmlFor="signup-email">E-mail</Label>
          <Input
            id="signup-email"
            type="email"
            autoComplete="username"
            required
            placeholder="voce@mmlo.app"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            disabled={pending}
          />
        </div>

        <div className="grid gap-1.5">
          <Label htmlFor="signup-password">Senha</Label>
          <Input
            id="signup-password"
            type="password"
            autoComplete="new-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            disabled={pending}
          />
        </div>

        <div className="grid gap-1.5">
          <Label htmlFor="signup-confirm">Confirmar senha</Label>
          <Input
            id="signup-confirm"
            type="password"
            autoComplete="new-password"
            required
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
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
          {pending ? "Criando conta..." : "Criar conta"}
        </Button>

        <p className="text-center text-xs text-gk-muted">
          Já possui conta?{" "}
          <Link
            to={`/login${preserveSearch}`}
            className="font-medium text-gk-fg-strong underline-offset-4 hover:underline"
          >
            Entrar
          </Link>
        </p>
      </form>
    </AuthShell>
  );
}
