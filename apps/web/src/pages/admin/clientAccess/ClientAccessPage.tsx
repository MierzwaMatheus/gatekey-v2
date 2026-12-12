import { HudPanel, SectionTitle } from "@gatekey/ui";
import { useQuery } from "convex/react";
import { ArrowLeft } from "lucide-react";
import { useMemo } from "react";
import { Link, useParams } from "react-router";
import { api, type Id } from "../../../lib/convexApi";
import { useAdminContext } from "../AdminContext";
import { AccessLevelsSummary } from "./AccessLevelsSummary";
import { BulkAddBuilder } from "./BulkAddBuilder";
import { CurrentAccessList } from "./CurrentAccessList";

/**
 * Acesso em lote de um app: os níveis que ele oferece, quem já tem acesso (com revogação
 * em lote) e a montagem de um lote para liberar a várias pessoas de uma vez.
 */
export function ClientAccessPage() {
  const { clientId: rawId } = useParams();
  const clientId = rawId as Id<"clients">;
  const { selectedTenantId, notify } = useAdminContext();
  const tenantId = selectedTenantId as Id<"tenants"> | null;
  const clients = useQuery(api.admin.clients.listByTenant, tenantId ? { tenantId } : "skip");
  const schema = useQuery(api.admin.accessSchema.get, { clientId });
  const rows = useQuery(api.admin.bulkAccess.listAppAccess, { clientId });
  const entities = useQuery(api.admin.entities.listAll, tenantId ? { tenantId } : "skip");
  const names = useMemo(
    () => new Map((entities ?? []).map((e) => [e._id as string, e.name])),
    [entities],
  );
  const entityName = (id: string) => names.get(id) ?? id;
  const client = clients?.find((c) => c._id === clientId);

  return (
    <div className="grid gap-6">
      <div className="flex flex-wrap items-center gap-3">
        <Link
          to="/admin/clients"
          className="flex items-center gap-1 text-sm text-gk-muted hover:text-gk-fg-strong"
        >
          <ArrowLeft className="h-4 w-4" /> Clients
        </Link>
        <SectionTitle>Acesso em lote{client ? ` · ${client.name}` : ""}</SectionTitle>
      </div>

      {!tenantId ? (
        <HudPanel className="p-6 text-sm text-gk-muted">Escolha um tenant.</HudPanel>
      ) : schema === undefined ? (
        <HudPanel className="p-6 text-sm text-gk-muted">Carregando…</HudPanel>
      ) : schema === null ? (
        <HudPanel className="p-6 text-sm text-gk-muted">
          Este app ainda não tem os níveis de acesso definidos. Configure em Access Schema.
        </HudPanel>
      ) : (
        <>
          <HudPanel className="p-4">
            <AccessLevelsSummary schema={schema} />
          </HudPanel>
          <HudPanel className="p-4">
            <CurrentAccessList
              clientId={clientId}
              schema={schema}
              rows={rows}
              entityName={entityName}
              notify={notify}
            />
          </HudPanel>
          <HudPanel className="p-4">
            <BulkAddBuilder
              clientId={clientId}
              tenantId={tenantId}
              schema={schema}
              rows={rows}
              entityName={entityName}
              notify={notify}
            />
          </HudPanel>
        </>
      )}
    </div>
  );
}
