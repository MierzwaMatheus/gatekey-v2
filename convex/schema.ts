import { defineSchema } from "convex/server";
import { accessTables } from "./schema/access";
import { auditTables } from "./schema/audit";
import { emailsTables } from "./schema/emails";
import { migrationsTables } from "./schema/migrations";
import { authTables } from "./schema/auth";
import { clientsTables } from "./schema/clients";
import { keysTables } from "./schema/keys";
import { lookupTables } from "./schema/lookup";
import { mfaTables } from "./schema/mfa";
import { notificationsTables } from "./schema/notifications";
import { oidcTables } from "./schema/oidc";
import { phoneLoginTables } from "./schema/phoneLogin";
import { rateLimitTables } from "./schema/rateLimit";
import { tenantsTables } from "./schema/tenants";
import { userPrefsTables } from "./schema/userPrefs";
import { userProfilesTables } from "./schema/userProfiles";

export default defineSchema({
  ...authTables,
  ...tenantsTables,
  ...migrationsTables,
  ...emailsTables,
  ...clientsTables,
  ...accessTables,
  ...userProfilesTables,
  ...auditTables,
  ...keysTables,
  ...oidcTables,
  ...phoneLoginTables,
  ...rateLimitTables,
  ...lookupTables,
  ...mfaTables,
  ...notificationsTables,
  ...userPrefsTables,
});
