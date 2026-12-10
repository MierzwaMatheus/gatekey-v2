import { HudPanel, SectionTitle } from "@gatekey/ui";
import { useQuery } from "convex/react";
import { api } from "../../lib/convexApi";
import { formatTimestamp } from "./adminUtils";

export function KeysSection() {
  const keys = useQuery(api.admin.keys.list, {});

  return (
    <div className="grid gap-6">
      <SectionTitle>Chaves de Assinatura</SectionTitle>

      {!keys ? (
        <HudPanel className="p-6 text-sm text-gk-muted">Carregando chaves...</HudPanel>
      ) : keys.length === 0 ? (
        <HudPanel className="p-6 text-sm text-gk-muted">Nenhuma chave registrada.</HudPanel>
      ) : (
        <div className="grid gap-3">
          {keys.map((k) => (
            <HudPanel
              key={k.kid}
              className="flex flex-wrap items-center justify-between gap-4 p-4"
            >
              <div className="grid gap-1">
                <div className="flex items-center gap-2">
                  <code className="font-mono text-sm font-semibold text-gk-fg-strong">{k.kid}</code>
                  <span className="rounded border border-white/15 px-2 py-0.5 font-mono text-xs text-gk-muted">
                    {k.alg}
                  </span>
                  <span className="rounded border border-gk-accent/40 bg-gk-accent/10 px-2 py-0.5 font-mono text-xs text-gk-accent">
                    {k.status}
                  </span>
                </div>
                <p className="font-mono text-xs text-gk-muted">
                  Criada: {formatTimestamp(k.createdAt)} · Ativa: {formatTimestamp(k.activatesAt)}
                  {k.retiresAt ? ` · Aposenta: ${formatTimestamp(k.retiresAt)}` : ""}
                </p>
              </div>
            </HudPanel>
          ))}
        </div>
      )}
    </div>
  );
}
