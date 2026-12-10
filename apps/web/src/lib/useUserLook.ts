import { useConvexAuth, useQuery } from "convex/react";
import { useEffect } from "react";
import { api } from "./convexApi";

const HEX = /^#[0-9a-f]{6}$/i;

/**
 * Preferências da pessoa (Minha conta) aplicadas ao próprio GateKey: nome e foto para a
 * barra lateral e a cor de destaque no tema. Sem cor escolhida, volta ao padrão.
 */
export function useUserLook() {
  const { isAuthenticated } = useConvexAuth();
  const prefs = useQuery(api.account.prefs.get, isAuthenticated ? {} : "skip");
  const accent = prefs?.accentColor;

  useEffect(() => {
    const root = document.documentElement.style;
    if (accent && HEX.test(accent)) root.setProperty("--gk-brand-color", accent);
    else root.removeProperty("--gk-brand-color");
  }, [accent]);

  return {
    name: prefs?.name?.trim() || undefined,
    photoUrl: prefs?.photoUrl ?? undefined,
  };
}
