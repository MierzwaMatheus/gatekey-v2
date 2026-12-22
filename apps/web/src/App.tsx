import { BrowserRouter, Navigate, Route, Routes } from "react-router";
import { SessionBoundary } from "./components/SessionBoundary";
import { DevUiPage } from "./pages/DevUiPage";
import { AccountPage } from "./pages/account/AccountPage";
import { AccessSchemaSection } from "./pages/admin/AccessSchemaSection";
import { AdminLayout } from "./pages/admin/AdminLayout";
import { MyAppsSection } from "./pages/admin/MyAppsSection";
import { SuperAdminsSection } from "./pages/admin/SuperAdminsSection";
import { AnnouncementsSection } from "./pages/admin/AnnouncementsSection";
import { AuditLogSection } from "./pages/admin/AuditLogSection";
import { ClientAccessPage } from "./pages/admin/clientAccess/ClientAccessPage";
import { ClientsSection } from "./pages/admin/ClientsSection";
import { EntitiesSection } from "./pages/admin/EntitiesSection";
import { InvitesSection } from "./pages/admin/InvitesSection";
import { KeysSection } from "./pages/admin/KeysSection";
import { McpSection } from "./pages/admin/McpSection";
import { PendingAccessSection } from "./pages/admin/PendingAccessSection";
import { TenantsSection } from "./pages/admin/TenantsSection";
import { UsersSection } from "./pages/admin/UsersSection";
import { ConfirmEmailChangePage } from "./pages/auth/ConfirmEmailChangePage";
import { ConsentPage } from "./pages/auth/ConsentPage";
import { ErrorPage } from "./pages/auth/ErrorPage";
import { InviteAcceptPage } from "./pages/auth/InviteAcceptPage";
import { LoginPage } from "./pages/auth/LoginPage";
import { PendingAccessPage } from "./pages/auth/PendingAccessPage";
import { PrivacyPage } from "./pages/auth/PrivacyPage";
import { ResetPasswordPage } from "./pages/auth/ResetPasswordPage";
import { SignUpPage } from "./pages/auth/SignUpPage";
import { ValidateEmailPage } from "./pages/auth/ValidateEmailPage";
import { MfaEnrollPage } from "./pages/mfa/MfaEnrollPage";
import { MfaVerifyPage } from "./pages/mfa/MfaVerifyPage";
import { PhonePage } from "./pages/phone/PhonePage";
import { ConnectPage } from "./pages/connect/ConnectPage";

export function App() {
  return (
    <BrowserRouter>
      <SessionBoundary>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/cadastro" element={<SignUpPage />} />
          <Route path="/validate-email" element={<ValidateEmailPage />} />
          <Route path="/reset-password" element={<ResetPasswordPage />} />
          <Route path="/confirm-email-change" element={<ConfirmEmailChangePage />} />
          <Route path="/convite" element={<InviteAcceptPage />} />
          <Route path="/consent" element={<ConsentPage />} />
          <Route path="/t/:slug/acesso-pendente" element={<PendingAccessPage />} />
          <Route path="/erro" element={<ErrorPage />} />
          <Route path="/privacidade" element={<PrivacyPage />} />
          <Route path="/mfa/cadastrar" element={<MfaEnrollPage />} />
          <Route path="/mfa/verificar" element={<MfaVerifyPage />} />
          <Route path="/conta" element={<AccountPage />} />
          <Route path="/celular" element={<PhonePage />} />
          <Route path="/connect" element={<ConnectPage />} />
          <Route path="/admin" element={<AdminLayout />}>
            <Route index element={<TenantsSection />} />
            <Route path="apps" element={<MyAppsSection />} />
            <Route path="tenants" element={<TenantsSection />} />
            <Route path="clients" element={<ClientsSection />} />
            <Route path="clients/:clientId/acessos" element={<ClientAccessPage />} />
            <Route path="access-schema" element={<AccessSchemaSection />} />
            <Route path="entities" element={<EntitiesSection />} />
            <Route path="users" element={<UsersSection />} />
            <Route path="invites" element={<InvitesSection />} />
            <Route path="pending" element={<PendingAccessSection />} />
            <Route path="novidades" element={<AnnouncementsSection />} />
            <Route path="mcp" element={<McpSection />} />
            <Route path="audit" element={<AuditLogSection />} />
            <Route path="keys" element={<KeysSection />} />
            <Route path="super-admins" element={<SuperAdminsSection />} />
          </Route>
          <Route path="/dev/ui" element={<DevUiPage />} />
          <Route path="*" element={<Navigate to="/login" replace />} />
        </Routes>
      </SessionBoundary>
    </BrowserRouter>
  );
}
