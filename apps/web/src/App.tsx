import { BrowserRouter, Navigate, Route, Routes } from "react-router";
import { DevUiPage } from "./pages/DevUiPage";

function PlaceholderPage({ title }: { title: string }) {
  return <main>{title}</main>;
}

export function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/login" element={<PlaceholderPage title="Login" />} />
        <Route path="/consent" element={<PlaceholderPage title="Consent" />} />
        <Route path="/admin" element={<PlaceholderPage title="Admin" />} />
        <Route path="/dev/ui" element={<DevUiPage />} />
        <Route path="*" element={<Navigate to="/login" replace />} />
      </Routes>
    </BrowserRouter>
  );
}
