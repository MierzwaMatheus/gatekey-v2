import { defineSchema } from "convex/server";
import { auditTables } from "./schema/audit";
import { clientsTables } from "./schema/clients";
import { tenantsTables } from "./schema/tenants";
import { usersPlaceholderTables } from "./schema/usersPlaceholder";

export default defineSchema({
  ...usersPlaceholderTables,
  ...tenantsTables,
  ...clientsTables,
  ...auditTables,
});
