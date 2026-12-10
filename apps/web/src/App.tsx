import { BrowserRouter, Navigate, Route, Routes } from "react-router";
import { DevUiPage } from "./pages/DevUiPage";
import { AccountPage } from "./pages/account/AccountPage";
import { AccessSchemaSection } from "./pages/admin/AccessSchemaSection";
import { AdminLayout } from "./pages/admin/AdminLayout";
import { AdminLoginPage } from "./pages/admin/AdminLoginPage";
import { AuditLogSection } from "./pages/admin/AuditLogSection";
import { ClientsSection } from "./pages/admin/ClientsSection";
import { EntitiesSection } from "./pages/admin/EntitiesSection";
import { InvitesSection } from "./pages/admin/InvitesSection";
import { KeysSection } from "./pages/admin/KeysSection";
import { PendingAccessSection } from "./pages/admin/PendingAccessSection";
import { TenantsSection } from "./pages/admin/TenantsSection";
import { UsersGrantsSection } from "./pages/admin/UsersGrantsSection";
import { MfaEnrollPage } from "./pages/mfa/MfaEnrollPage";
import { MfaVerifyPage } from "./pages/mfa/MfaVerifyPage";

function PlaceholderPage({ title }: { title: string }) {
  return <main>{title}</main>;
}

export function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/login" element={<PlaceholderPage title="Login" />} />
        <Route path="/consent" element={<PlaceholderPage title="Consent" />} />
        <Route path="/mfa/cadastrar" element={<MfaEnrollPage />} />
        <Route path="/mfa/verificar" element={<MfaVerifyPage />} />
        <Route path="/conta" element={<AccountPage />} />
        <Route path="/admin/entrar" element={<AdminLoginPage />} />
        <Route path="/admin" element={<AdminLayout />}>
          <Route index element={<TenantsSection />} />
          <Route path="tenants" element={<TenantsSection />} />
          <Route path="clients" element={<ClientsSection />} />
          <Route path="access-schema" element={<AccessSchemaSection />} />
          <Route path="entities" element={<EntitiesSection />} />
          <Route path="users" element={<UsersGrantsSection />} />
          <Route path="invites" element={<InvitesSection />} />
          <Route path="pending" element={<PendingAccessSection />} />
          <Route path="audit" element={<AuditLogSection />} />
          <Route path="keys" element={<KeysSection />} />
        </Route>
        <Route path="/dev/ui" element={<DevUiPage />} />
        <Route path="*" element={<Navigate to="/login" replace />} />
      </Routes>
    </BrowserRouter>
  );
}
