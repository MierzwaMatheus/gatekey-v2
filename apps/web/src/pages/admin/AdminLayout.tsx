import { useAuthActions } from "@convex-dev/auth/react";
import {
  Button,
  Sidebar,
  Toast,
  ToastClose,
  ToastDescription,
  ToastProvider,
  ToastTitle,
  ToastViewport,
  type SidebarNavItem,
} from "@gatekey/ui";
import {
  AppWindow,
  Bot,
  Building2,
  ClipboardList,
  GitBranch,
  KeyRound,
  Layers,
  LogOut,
  MailPlus,
  Megaphone,
  ShieldCheck,
  ShieldPlus,
  UserCheck,
  UserCog,
  Users,
} from "lucide-react";
import { useState } from "react";
import { Navigate, Outlet, useLocation, useNavigate } from "react-router";
import { useConvexAuth, useQuery } from "convex/react";
import { ProtectedRoute } from "../../components/ProtectedRoute";
import { TemporaryBanner } from "../../components/TemporaryBanner";
import { useUserLook } from "../../lib/useUserLook";
import { api, type Id } from "../../lib/convexApi";
import type { AdminOutletContext } from "./AdminContext";
import { StrongLoginNotice } from "./StrongLoginNotice";

export function AdminLayout() {
  const { isAuthenticated } = useConvexAuth();
  const { signOut } = useAuthActions();
  const location = useLocation();
  const navigate = useNavigate();

  const session = useQuery(api.auth.getCurrentSession, isAuthenticated ? {} : "skip");
  const look = useUserLook();
  const me = useQuery(
    api.admin.tenants.me,
    isAuthenticated && session && !session.mfaPending ? {} : "skip",
  );
  const tenants = useQuery(
    api.admin.tenants.list,
    isAuthenticated && session && !session.mfaPending ? {} : "skip",
  );
  const managedApps = useQuery(
    api.admin.delegated.myManagedApps,
    isAuthenticated && session && !session.mfaPending ? {} : "skip",
  );

  const [selectedTenantId, setSelectedTenantId] = useState<Id<"tenants"> | null>(null);
  const [selectedClientId, setSelectedClientId] = useState<Id<"clients"> | null>(null);
  const [toast, setToast] = useState<{ title: string; description?: string } | null>(null);

  const effectiveTenantId = tenants?.some((t) => t._id === selectedTenantId)
    ? selectedTenantId
    : (tenants?.[0]?._id ?? null);

  // Quem não administra nada também usa o painel: vê os próprios apps e cuida da conta.
  const isAdmin =
    me === undefined || tenants === undefined || me.isSuperAdmin || tenants.length > 0;
  const isDelegatedManager = !isAdmin && (managedApps === undefined || managedApps.length > 0);
  const onIndex = location.pathname === "/admin" || location.pathname === "/admin/";

  const myItems: SidebarNavItem[] = [
    {
      id: "apps",
      label: "Meus apps",
      href: "/admin/apps",
      icon: <AppWindow className="h-4 w-4" />,
      active: location.pathname === "/admin/apps" || (!isAdmin && onIndex),
    },
  ];

  const adminItems: SidebarNavItem[] = [
    {
      id: "tenants",
      label: "Tenants",
      href: "/admin/tenants",
      icon: <Building2 className="h-4 w-4" />,
      active: onIndex || location.pathname === "/admin/tenants",
    },
    {
      id: "clients",
      label: "Clients",
      href: "/admin/clients",
      icon: <Layers className="h-4 w-4" />,
      active: location.pathname === "/admin/clients",
    },
    {
      id: "access-schema",
      label: "Regras de acesso",
      href: "/admin/access-schema",
      icon: <ShieldCheck className="h-4 w-4" />,
      active: location.pathname === "/admin/access-schema",
    },
    {
      id: "entities",
      label: "Entidades",
      href: "/admin/entities",
      icon: <GitBranch className="h-4 w-4" />,
      active: location.pathname === "/admin/entities",
    },
    {
      id: "users",
      label: "Usuários",
      href: "/admin/users",
      icon: <Users className="h-4 w-4" />,
      active: location.pathname === "/admin/users",
    },
    {
      id: "invites",
      label: "Convites",
      href: "/admin/invites",
      icon: <MailPlus className="h-4 w-4" />,
      active: location.pathname === "/admin/invites",
    },
    {
      id: "pending",
      label: "Acessos Pendentes",
      href: "/admin/pending",
      icon: <UserCheck className="h-4 w-4" />,
      active: location.pathname === "/admin/pending",
    },
    {
      id: "announcements",
      label: "Novidades",
      href: "/admin/novidades",
      icon: <Megaphone className="h-4 w-4" />,
      active: location.pathname === "/admin/novidades",
    },
    {
      id: "mcp",
      label: "Agentes (MCP)",
      href: "/admin/mcp",
      icon: <Bot className="h-4 w-4" />,
      active: location.pathname === "/admin/mcp",
    },
    {
      id: "audit",
      label: "Audit Log",
      href: "/admin/audit",
      icon: <ClipboardList className="h-4 w-4" />,
      active: location.pathname === "/admin/audit",
    },
    ...(me?.isSuperAdmin
      ? [
          {
            id: "keys",
            label: "Chaves de Assinatura",
            href: "/admin/keys",
            icon: <KeyRound className="h-4 w-4" />,
            active: location.pathname === "/admin/keys",
          },
          {
            id: "super-admins",
            label: "Super admins",
            href: "/admin/super-admins",
            icon: <ShieldPlus className="h-4 w-4" />,
            active: location.pathname === "/admin/super-admins",
          },
        ]
      : []),
  ];
  const delegatedItems: SidebarNavItem[] = isDelegatedManager
    ? [
        {
          id: "users",
          label: "Usuários",
          href: "/admin/users",
          icon: <Users className="h-4 w-4" />,
          active: location.pathname === "/admin/users",
        },
      ]
    : [];
  const navItems = isAdmin ? [...myItems, ...adminItems] : [...myItems, ...delegatedItems];

  const selectedTenant = tenants?.find((t) => t._id === effectiveTenantId) ?? null;

  const contextValue: AdminOutletContext = {
    isSuperAdmin: me?.isSuperAdmin ?? false,
    tenants: tenants ?? [],
    selectedTenant,
    selectedTenantId: effectiveTenantId,
    setSelectedTenantId: (id) => {
      setSelectedTenantId(id);
      setSelectedClientId(null);
    },
    selectedClientId,
    setSelectedClientId,
    notify: (title, description) => setToast({ title, description }),
  };

  // Sem papel de admin, só "Meus apps" (e "Usuários" para gestor delegado).
  const allowedNonAdmin =
    location.pathname === "/admin/apps" ||
    (isDelegatedManager && location.pathname === "/admin/users");
  if (!isAdmin && !allowedNonAdmin) {
    return <Navigate to="/admin/apps" replace />;
  }

  return (
    <ProtectedRoute>
      <ToastProvider>
        <div className="flex min-h-screen flex-col bg-gk-bg text-gk-fg lg:flex-row">
          <Sidebar
            navItems={navItems}
            user={{
              name: look.name ?? session?.email?.split("@")[0] ?? "Você",
              avatarSrc: look.photoUrl,
              email: session?.email ?? undefined,
              role: me?.isSuperAdmin
                ? "super_admin"
                : isAdmin
                  ? "tenant_admin"
                  : isDelegatedManager
                    ? "gestor"
                    : "usuário",
            }}
            onNavigate={(item) => navigate(item.href)}
            footerExtra={
              <div className="grid gap-2">
                {tenants && tenants.length > 0 ? (
                  <div className="grid gap-1">
                    <label
                      htmlFor="sidebar-tenant-select"
                      className="font-mono text-[10px] uppercase tracking-wider text-gk-muted"
                    >
                      Tenant ativo
                    </label>
                    <select
                      id="sidebar-tenant-select"
                      value={effectiveTenantId ?? ""}
                      onChange={(e) => {
                        setSelectedTenantId(e.target.value as Id<"tenants">);
                        setSelectedClientId(null);
                      }}
                      className="h-8 rounded border border-white/15 bg-gk-surface px-2 text-xs text-gk-fg-strong focus:border-gk-accent focus:outline-none"
                    >
                      {tenants.map((t) => (
                        <option key={t._id} value={t._id}>
                          {t.name} ({t.slug})
                        </option>
                      ))}
                    </select>
                  </div>
                ) : null}
                <Button
                  variant="ghost"
                  size="sm"
                  className="justify-start gap-2 text-gk-muted hover:text-gk-fg-strong"
                  onClick={() => navigate("/conta")}
                >
                  <UserCog className="h-3.5 w-3.5" />
                  Minha conta
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="justify-start gap-2 text-gk-muted hover:text-gk-fg-strong"
                  onClick={() => void signOut()}
                >
                  <LogOut className="h-3.5 w-3.5" />
                  Sair
                </Button>
              </div>
            }
          />

          <main className="flex-1 overflow-x-clip px-4 py-6 sm:px-8 lg:px-10">
            <div className="mx-auto max-w-6xl">
              {session?.temporaryUntil !== undefined ? (
                <TemporaryBanner until={session.temporaryUntil} />
              ) : null}
              {me?.strongLoginRequired ? (
                <StrongLoginNotice
                  onOpenAccount={() => navigate("/conta")}
                  onSignOut={() => void signOut()}
                />
              ) : null}
              <Outlet context={contextValue} />
            </div>
          </main>
        </div>

        {toast ? (
          <Toast open onOpenChange={(open) => !open && setToast(null)}>
            <ToastTitle>{toast.title}</ToastTitle>
            {toast.description ? <ToastDescription>{toast.description}</ToastDescription> : null}
            <ToastClose />
          </Toast>
        ) : null}
        <ToastViewport />
      </ToastProvider>
    </ProtectedRoute>
  );
}
