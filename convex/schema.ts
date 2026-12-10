import { defineSchema } from "convex/server";
import { accessTables } from "./schema/access";
import { auditTables } from "./schema/audit";
import { clientsTables } from "./schema/clients";
import { keysTables } from "./schema/keys";
import { rateLimitTables } from "./schema/rateLimit";
import { tenantsTables } from "./schema/tenants";
import { userProfilesTables } from "./schema/userProfiles";
import { usersPlaceholderTables } from "./schema/usersPlaceholder";

export default defineSchema({
  ...usersPlaceholderTables,
  ...tenantsTables,
  ...clientsTables,
  ...accessTables,
  ...userProfilesTables,
  ...auditTables,
  ...keysTables,
  ...rateLimitTables,
});
