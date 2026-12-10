import { useQuery } from "convex/react";
import { useEffect } from "react";
import { api, type Id } from "../../lib/convexApi";
import { useAdminContext } from "./AdminContext";

export function useTenantClients() {
  const { selectedTenantId, selectedClientId, setSelectedClientId } = useAdminContext();
  const clients = useQuery(
    api.admin.clients.listByTenant,
    selectedTenantId ? { tenantId: selectedTenantId } : "skip",
  );

  useEffect(() => {
    if (clients && clients.length > 0) {
      const exists = clients.some((c) => c._id === selectedClientId);
      if (!exists) {
        setSelectedClientId(clients[0]!._id);
      }
    }
  }, [clients, selectedClientId, setSelectedClientId]);

  return {
    clients: clients ?? [],
    selectedClientId,
    setSelectedClientId,
    selectedClient: clients?.find((c) => c._id === selectedClientId) ?? null,
  };
}

export function ClientSelector({
  clients,
  selectedClientId,
  onSelect,
}: {
  clients: { _id: Id<"clients">; name: string; clientId: string }[];
  selectedClientId: Id<"clients"> | null;
  onSelect: (id: Id<"clients">) => void;
}) {
  if (clients.length === 0) {
    return (
      <p className="text-sm text-gk-muted">
        Nenhum client cadastrado neste tenant. Crie um na aba Clients.
      </p>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-3">
      <label htmlFor="active-client-select" className="font-mono text-xs text-gk-muted">
        Client:
      </label>
      <select
        id="active-client-select"
        value={selectedClientId ?? ""}
        onChange={(e) => onSelect(e.target.value as Id<"clients">)}
        className="h-9 rounded-md border border-white/15 bg-gk-surface px-3 text-sm text-gk-fg-strong focus:border-gk-accent focus:outline-none"
      >
        {clients.map((c) => (
          <option key={c._id} value={c._id}>
            {c.name} ({c.clientId})
          </option>
        ))}
      </select>
    </div>
  );
}
