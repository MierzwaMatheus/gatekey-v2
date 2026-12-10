import { Button, HudPanel, Input, Label, SectionTitle } from "@gatekey/ui";
import { useQuery } from "convex/react";
import { useState } from "react";
import { api, type Id } from "../../lib/convexApi";
import { useAdminContext } from "./AdminContext";
import { useTenantClients } from "./ClientSelector";
import { formatTimestamp } from "./adminUtils";

export function AuditLogSection() {
  const { selectedTenantId } = useAdminContext();
  const { clients } = useTenantClients();

  const [action, setAction] = useState("");
  const [clientId, setClientId] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [cursor, setCursor] = useState<string | null>(null);

  const fromMs = fromDate ? new Date(`${fromDate}T00:00:00`).getTime() : undefined;
  const toMs = toDate ? new Date(`${toDate}T23:59:59.999`).getTime() : undefined;

  const page = useQuery(
    api.admin.audit.search,
    selectedTenantId
      ? {
          tenantId: selectedTenantId,
          paginationOpts: { numItems: 25, cursor },
          ...(action.trim() ? { action: action.trim() } : {}),
          ...(clientId ? { clientId: clientId as Id<"clients"> } : {}),
          ...(fromMs !== undefined && !Number.isNaN(fromMs) ? { from: fromMs } : {}),
          ...(toMs !== undefined && !Number.isNaN(toMs) ? { to: toMs } : {}),
        }
      : "skip",
  );

  return (
    <div className="grid gap-6">
      <SectionTitle>Audit Log</SectionTitle>

      <HudPanel className="grid gap-3 p-4 sm:grid-cols-4">
        <div className="grid gap-1">
          <Label htmlFor="audit-action">Ação</Label>
          <Input
            id="audit-action"
            placeholder="ex: grant.created"
            value={action}
            onChange={(e) => {
              setAction(e.target.value);
              setCursor(null);
            }}
          />
        </div>
        <div className="grid gap-1">
          <Label htmlFor="audit-client">Client</Label>
          <select
            id="audit-client"
            value={clientId}
            onChange={(e) => {
              setClientId(e.target.value);
              setCursor(null);
            }}
            className="h-10 rounded-md border border-white/15 bg-gk-surface px-2 text-sm text-gk-fg-strong"
          >
            <option value="">Todos</option>
            {clients.map((c) => (
              <option key={c._id} value={c._id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
        <div className="grid gap-1">
          <Label htmlFor="audit-from">De</Label>
          <Input
            id="audit-from"
            type="date"
            value={fromDate}
            onChange={(e) => {
              setFromDate(e.target.value);
              setCursor(null);
            }}
          />
        </div>
        <div className="grid gap-1">
          <Label htmlFor="audit-to">Até</Label>
          <Input
            id="audit-to"
            type="date"
            value={toDate}
            onChange={(e) => {
              setToDate(e.target.value);
              setCursor(null);
            }}
          />
        </div>
      </HudPanel>

      {page ? (
        page.page.length === 0 ? (
          <HudPanel className="p-6 text-sm text-gk-muted">
            Nenhum evento encontrado com esses filtros.
          </HudPanel>
        ) : (
          <div className="grid gap-2">
            {page.page.map((entry) => (
              <HudPanel
                key={entry._id}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs"
              >
                <div className="grid gap-1">
                  <div className="flex flex-wrap items-center gap-2 font-mono">
                    <span className="font-semibold text-gk-accent-2">{entry.action}</span>
                    <span className="text-gk-muted">
                      ator: {entry.actor.type}
                      {"userId" in entry.actor ? `(${entry.actor.userId})` : ""}
                      {"clientId" in entry.actor ? `(${entry.actor.clientId})` : ""}
                    </span>
                    <span className="text-gk-muted">
                      alvo: {entry.target.type}({entry.target.id})
                    </span>
                  </div>
                  {entry.details ? (
                    <code className="font-mono text-[11px] text-gk-muted">
                      {JSON.stringify(entry.details)}
                    </code>
                  ) : null}
                </div>
                <span className="font-mono text-gk-muted">{formatTimestamp(entry.at)}</span>
              </HudPanel>
            ))}
            {!page.isDone ? (
              <Button variant="outline" size="sm" onClick={() => setCursor(page.continueCursor)}>
                Carregar mais
              </Button>
            ) : null}
          </div>
        )
      ) : null}
    </div>
  );
}
