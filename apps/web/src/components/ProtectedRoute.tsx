import { useConvexAuth, useQuery } from "convex/react";
import type { ReactNode } from "react";
import { Navigate, useLocation } from "react-router";
import { api } from "../lib/convexApi";

export function ProtectedRoute({ children }: { children: ReactNode }) {
  const { isAuthenticated, isLoading } = useConvexAuth();
  const location = useLocation();
  const session = useQuery(api.auth.getCurrentSession, isAuthenticated ? {} : "skip");

  const fullPath = `${location.pathname}${location.search}`;

  if (isLoading || (isAuthenticated && session === undefined)) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-gk-bg text-sm text-gk-muted">
        Carregando sessão...
      </div>
    );
  }

  if (!isAuthenticated || session === null) {
    return <Navigate to="/admin/entrar" state={{ from: fullPath }} replace />;
  }

  if (session.mfaStatus === "enroll_required") {
    return <Navigate to="/mfa/cadastrar" state={{ from: fullPath }} replace />;
  }

  if (session.mfaStatus === "pending") {
    return <Navigate to="/mfa/verificar" state={{ from: fullPath }} replace />;
  }

  return <>{children}</>;
}
