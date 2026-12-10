import { useOutletContext } from "react-router";
import type { Doc, Id } from "../../lib/convexApi";

export type AdminOutletContext = {
  isSuperAdmin: boolean;
  tenants: Doc<"tenants">[];
  selectedTenant: Doc<"tenants"> | null;
  selectedTenantId: Id<"tenants"> | null;
  setSelectedTenantId: (id: Id<"tenants">) => void;
  selectedClientId: Id<"clients"> | null;
  setSelectedClientId: (id: Id<"clients"> | null) => void;
  notify: (title: string, description?: string) => void;
};

export function useAdminContext() {
  return useOutletContext<AdminOutletContext>();
}
