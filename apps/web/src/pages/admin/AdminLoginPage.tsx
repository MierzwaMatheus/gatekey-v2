import { useSignInWithEmailPassword } from "@convex-dev/auth/methods/email-password/react";
import { AuthShell, Button, Input, Label } from "@gatekey/ui";
import { useConvexAuth } from "convex/react";
import { useEffect, useState, type FormEvent } from "react";
import { useLocation, useNavigate } from "react-router";
import { api } from "../../lib/convexApi";
import { getRedirectTarget } from "../../lib/redirect";

export function AdminLoginPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const { isAuthenticated, isLoading } = useConvexAuth();
  const { signIn, pending } = useSignInWithEmailPassword(api.auth);

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);

  const target = getRedirectTarget(location, "/admin");

  useEffect(() => {
    if (!isLoading && isAuthenticated) {
      navigate(target, { replace: true });
    }
  }, [isAuthenticated, isLoading, navigate, target]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    const result = await signIn({ email: email.trim(), password });
    if (result.status === "complete") {
      navigate(target, { replace: true });
      return;
    }

    const code = result.userError.error;
    switch (code) {
      case "INVALID_CREDENTIALS":
      case "USER_NOT_FOUND":
        setError("E-mail ou senha inválidos.");
        break;
      case "RATE_LIMITED":
        setError(
          `Muitas tentativas. Tente novamente em ${Math.ceil(result.userError.retryAfterMs / 1000)}s.`,
        );
        break;
      case "PASSWORD_TOO_SHORT":
      case "PASSWORD_TOO_LONG":
      case "PASSWORD_HAS_SURROUNDING_WHITESPACE":
        setError("Formato de senha inválido.");
        break;
      default:
        setError("Não foi possível entrar. Verifique se o e-mail já foi verificado.");
        break;
    }
  }

  return (
    <AuthShell
      title="Acesso ao painel"
      subtitle="Login provisório (e-mail e senha) até a entrega da tela definitiva."
    >
      <form onSubmit={handleSubmit} className="grid gap-4">
        <div className="grid gap-1.5">
          <Label htmlFor="admin-email">E-mail</Label>
          <Input
            id="admin-email"
            type="email"
            autoComplete="username"
            required
            placeholder="admin@mmlo.app"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            disabled={pending}
          />
        </div>

        <div className="grid gap-1.5">
          <Label htmlFor="admin-password">Senha</Label>
          <Input
            id="admin-password"
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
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
          {pending ? "Entrando..." : "Entrar"}
        </Button>
      </form>
    </AuthShell>
  );
}
