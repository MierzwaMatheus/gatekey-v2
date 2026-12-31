import { AuthShell, Button, TenantLogo } from "@gatekey/ui";
import { useConvexAuth, useMutation, useQuery } from "convex/react";
import { Check, ShieldCheck } from "lucide-react";
import { useState } from "react";
import { Navigate, useLocation, useNavigate } from "react-router";
import { AuthLoading } from "../../components/AuthLoading";
import { api } from "../../lib/convexApi";
import { friendlyError } from "../../lib/friendlyErrors";
import {
  clearPendingAuthRequest,
  createHandoffBrowserBinding,
  describeScopes,
  submitSsoSessionForm,
} from "../../lib/oidcFlow";

export function ConsentPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const { isAuthenticated, isLoading } = useConvexAuth();

  const searchParams = new URLSearchParams(location.search);
  const requestId = searchParams.get("auth_request")?.trim() ?? "";
  const tenantHint = searchParams.get("tenant")?.trim() ?? undefined;

  const session = useQuery(api.auth.getCurrentSession, isAuthenticated ? {} : "skip");
  const liveAuthRequest = useQuery(
    api.oidc.authorize.getAuthRequest,
    requestId ? { requestId } : "skip",
  );

  const completeAuthorization = useMutation(api.oidc.authorize.completeAuthorization);
  const denyAuthorization = useMutation(api.oidc.authorize.denyAuthorization);

  const [pending, setPending] = useState(false);
  // Cópia do pedido em conclusão: o servidor o encerra ao responder, e a consulta reativa pode
  // virar null antes da resposta. Sem ela, um "Permitir" que deu certo passava pela tela de erro.
  const [submitted, setSubmitted] = useState<typeof liveAuthRequest>(undefined);
  const authRequest = submitted ?? liveAuthRequest;
  const [error, setError] = useState<string | null>(null);

  const fullPath = `${location.pathname}${location.search}`;
  const effectiveTenant = authRequest?.branding;

  if (!requestId) {
    return <Navigate to="/erro?code=invalid_request" replace />;
  }

  if (authRequest === undefined) return <AuthLoading />;

  if (isLoading || (isAuthenticated && session === undefined)) {
    return (
      <AuthShell
        tenant={effectiveTenant}
        loginPage={authRequest?.loginPage}
        title="Autorizar acesso"
      >
        <p className="text-sm text-gk-muted">Carregando solicitação...</p>
      </AuthShell>
    );
  }

  if (authRequest === null) {
    return (
      <Navigate
        to={`/erro?code=invalid_request${
          tenantHint ? `&tenant=${encodeURIComponent(tenantHint)}` : ""
        }`}
        replace
      />
    );
  }

  if (!isAuthenticated || !session) {
    return (
      <Navigate
        to={`/login?auth_request=${encodeURIComponent(requestId)}&tenant=${encodeURIComponent(
          authRequest.tenantSlug,
        )}`}
        replace
      />
    );
  }

  if (session.mfaStatus === "enroll_required") {
    return <Navigate to="/mfa/cadastrar" state={{ from: fullPath }} replace />;
  }

  if (session.mfaStatus === "pending") {
    return <Navigate to="/mfa/verificar" state={{ from: fullPath }} replace />;
  }

  const scopes = describeScopes(authRequest.scopes);

  async function handleAllow() {
    if (!authRequest) return;
    setError(null);
    setPending(true);
    setSubmitted(authRequest);
    try {
      const browserBinding = createHandoffBrowserBinding();
      const res = await completeAuthorization({
        requestId,
        approveConsent: true,
        browserBinding,
      });
      if (res.status === "pending") {
        clearPendingAuthRequest();
        navigate(`/t/${encodeURIComponent(authRequest.tenantSlug)}/acesso-pendente`, {
          replace: true,
        });
        return;
      }
      if (res.status === "denied") {
        clearPendingAuthRequest();
        navigate(
          `/erro?auth_request=${encodeURIComponent(requestId)}&tenant=${encodeURIComponent(authRequest.tenantSlug)}`,
          { replace: true },
        );
        return;
      }
      if (res.status === "complete") {
        clearPendingAuthRequest();
        submitSsoSessionForm(authRequest.tenantSlug, res.handoffCode);
      }
    } catch (err) {
      setError(
        friendlyError(err, {
          appName: authRequest.clientName,
          fallback: "Não foi possível conceder autorização ao aplicativo.",
        }).message,
      );
      setPending(false);
      setSubmitted(undefined);
    }
  }

  async function handleDeny() {
    setError(null);
    setPending(true);
    setSubmitted(authRequest);
    try {
      const res = await denyAuthorization({ requestId });
      clearPendingAuthRequest();
      window.location.assign(res.redirectUrl);
    } catch (err) {
      setError(friendlyError(err, { fallback: "Não foi possível recusar a solicitação." }).message);
      setPending(false);
      setSubmitted(undefined);
    }
  }

  return (
    <AuthShell
      tenant={effectiveTenant}
      loginPage={authRequest.loginPage}
      title="Autorizar aplicativo"
      subtitle="Revise as permissões solicitadas antes de continuar."
    >
      <div className="grid grid-cols-1 gap-5">
        <div className="flex items-center gap-3 rounded-lg border border-white/10 bg-gk-bg/70 p-3.5">
          <TenantLogo
            src={authRequest.clientLogoUrl}
            name={authRequest.clientName}
            className="h-10 w-10 shrink-0"
          />
          <div className="min-w-0">
            <p className="truncate font-mono text-sm font-bold text-gk-fg-strong">
              {authRequest.clientName}
            </p>
            <p className="truncate text-xs text-gk-muted">
              deseja acessar sua conta ({session.email ?? "usuário"})
            </p>
          </div>
        </div>

        <div className="grid gap-2">
          <p className="flex items-center gap-1.5 font-mono text-xs uppercase tracking-wider text-gk-muted">
            <ShieldCheck className="h-3.5 w-3.5 text-gk-cyan" />
            Este aplicativo poderá:
          </p>
          <ul className="grid gap-2">
            {scopes.map((item) => (
              <li
                key={item.scope}
                className="flex items-start gap-2.5 rounded-lg border border-white/8 bg-gk-bg/40 px-3 py-2.5"
              >
                <Check className="mt-0.5 h-4 w-4 shrink-0 text-gk-lime" />
                <div className="grid gap-0.5">
                  <span className="text-sm font-medium text-gk-fg-strong">{item.title}</span>
                  <span className="text-xs text-gk-muted">{item.description}</span>
                </div>
              </li>
            ))}
          </ul>
        </div>

        {error ? (
          <p
            role="alert"
            className="rounded border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-300"
          >
            {error}
          </p>
        ) : null}

        <div className="grid grid-cols-2 gap-3">
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            onClick={() => void handleDeny()}
          >
            Recusar
          </Button>
          <Button type="button" disabled={pending} onClick={() => void handleAllow()}>
            {pending ? "Autorizando..." : "Permitir"}
          </Button>
        </div>
      </div>
    </AuthShell>
  );
}
