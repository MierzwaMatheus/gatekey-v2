import { useConvexAuthFromGateKey } from "@gatekey/convex";
import { GateKeyProvider } from "@gatekey/react";
import { ConvexProviderWithAuth, ConvexReactClient } from "convex/react";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";

const convex = new ConvexReactClient(import.meta.env.VITE_CONVEX_URL);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <GateKeyProvider
      issuer={import.meta.env.VITE_GATEKEY_ISSUER ?? "https://auth.mmlo.app/t/mmlo"}
      clientId={import.meta.env.VITE_GATEKEY_CLIENT_ID ?? "gk_meu_app"}
      redirectUri={`${window.location.origin}/callback`}
      postLogoutRedirectUri={window.location.origin}
      scopes={["openid", "profile", "email", "offline_access"]}
    >
      <ConvexProviderWithAuth client={convex} useAuth={useConvexAuthFromGateKey}>
        <App />
      </ConvexProviderWithAuth>
    </GateKeyProvider>
  </StrictMode>,
);
