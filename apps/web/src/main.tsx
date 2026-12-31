import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { SessionProvider } from "./components/SessionProvider";
import "./index.css";
import { convex } from "./lib/convex";

const rootElement = document.getElementById("root");
if (!rootElement) {
  throw new Error("Root element not found");
}

createRoot(rootElement).render(
  <StrictMode>
    <SessionProvider client={convex}>
      <App />
    </SessionProvider>
  </StrictMode>,
);
