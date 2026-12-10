import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, "../..", "");
  // Em dev, /t/* (OIDC, cookie SSO, Management API) vai para as HTTP actions do Convex,
  // como o proxy da Vercel faz em produção: mesmo host para a SPA e para o issuer.
  const convexSite = env.CONVEX_SITE_URL;
  return {
    envDir: "../..",
    envPrefix: ["VITE_", "CONVEX_URL"],
    plugins: [tailwindcss(), react()],
    server: convexSite
      ? { proxy: { "/t/": { target: convexSite, changeOrigin: true } } }
      : undefined,
  };
});
