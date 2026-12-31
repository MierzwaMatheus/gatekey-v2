/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as access from "../access.js";
import type * as accessSchema from "../accessSchema.js";
import type * as account_apps from "../account/apps.js";
import type * as account_deletion from "../account/deletion.js";
import type * as account_google from "../account/google.js";
import type * as account_prefs from "../account/prefs.js";
import type * as account_sessions from "../account/sessions.js";
import type * as account_temporary from "../account/temporary.js";
import type * as admin_access from "../admin/access.js";
import type * as admin_accessSchema from "../admin/accessSchema.js";
import type * as admin_announcements from "../admin/announcements.js";
import type * as admin_audit from "../admin/audit.js";
import type * as admin_auth from "../admin/auth.js";
import type * as admin_bulkAccess from "../admin/bulkAccess.js";
import type * as admin_clients from "../admin/clients.js";
import type * as admin_delegated from "../admin/delegated.js";
import type * as admin_entities from "../admin/entities.js";
import type * as admin_grants from "../admin/grants.js";
import type * as admin_invites from "../admin/invites.js";
import type * as admin_keys from "../admin/keys.js";
import type * as admin_notifications from "../admin/notifications.js";
import type * as admin_superAdmins from "../admin/superAdmins.js";
import type * as admin_tenants from "../admin/tenants.js";
import type * as admin_users from "../admin/users.js";
import type * as announcements from "../announcements.js";
import type * as audit from "../audit.js";
import type * as auth from "../auth.js";
import type * as authPasskey from "../authPasskey.js";
import type * as authPhone from "../authPhone.js";
import type * as authSession from "../authSession.js";
import type * as backchannel from "../backchannel.js";
import type * as bulkAccess from "../bulkAccess.js";
import type * as clientAccess from "../clientAccess.js";
import type * as clients from "../clients.js";
import type * as crons from "../crons.js";
import type * as delegatedHttp from "../delegatedHttp.js";
import type * as delegatedListing from "../delegatedListing.js";
import type * as delegatedScope from "../delegatedScope.js";
import type * as delegatedUsers from "../delegatedUsers.js";
import type * as emails_send from "../emails/send.js";
import type * as emails_templates from "../emails/templates.js";
import type * as entities from "../entities.js";
import type * as grants from "../grants.js";
import type * as health from "../health.js";
import type * as http from "../http.js";
import type * as invites from "../invites.js";
import type * as keyring_actions from "../keyring/actions.js";
import type * as keyring_crypto from "../keyring/crypto.js";
import type * as keyring_policy from "../keyring/policy.js";
import type * as keyring_store from "../keyring/store.js";
import type * as legacyPasswords from "../legacyPasswords.js";
import type * as lib_accessSchemaRules from "../lib/accessSchemaRules.js";
import type * as lib_accessStore from "../lib/accessStore.js";
import type * as lib_aesKey from "../lib/aesKey.js";
import type * as lib_appMfa from "../lib/appMfa.js";
import type * as lib_auditLabels from "../lib/auditLabels.js";
import type * as lib_auditRetention from "../lib/auditRetention.js";
import type * as lib_backupCodes from "../lib/backupCodes.js";
import type * as lib_clientIds from "../lib/clientIds.js";
import type * as lib_clientSecret from "../lib/clientSecret.js";
import type * as lib_device from "../lib/device.js";
import type * as lib_emails from "../lib/emails.js";
import type * as lib_errors from "../lib/errors.js";
import type * as lib_googleLogin from "../lib/googleLogin.js";
import type * as lib_grantInput from "../lib/grantInput.js";
import type * as lib_grantVersion from "../lib/grantVersion.js";
import type * as lib_inviteMailer from "../lib/inviteMailer.js";
import type * as lib_inviteText from "../lib/inviteText.js";
import type * as lib_inviteTokens from "../lib/inviteTokens.js";
import type * as lib_ipKey from "../lib/ipKey.js";
import type * as lib_keys from "../lib/keys.js";
import type * as lib_liveSession from "../lib/liveSession.js";
import type * as lib_loginPage from "../lib/loginPage.js";
import type * as lib_lookupState from "../lib/lookupState.js";
import type * as lib_managementScopes from "../lib/managementScopes.js";
import type * as lib_mappers from "../lib/mappers.js";
import type * as lib_mfaCrypto from "../lib/mfaCrypto.js";
import type * as lib_mfaLockout from "../lib/mfaLockout.js";
import type * as lib_mfaPolicy from "../lib/mfaPolicy.js";
import type * as lib_notificationAudience from "../lib/notificationAudience.js";
import type * as lib_passwordReset from "../lib/passwordReset.js";
import type * as lib_rateLimitConfig from "../lib/rateLimitConfig.js";
import type * as lib_redirectUris from "../lib/redirectUris.js";
import type * as lib_sdkAuth from "../lib/sdkAuth.js";
import type * as lib_session from "../lib/session.js";
import type * as lib_totp from "../lib/totp.js";
import type * as lib_userEmails from "../lib/userEmails.js";
import type * as lib_userPrefsRules from "../lib/userPrefsRules.js";
import type * as lib_validators from "../lib/validators.js";
import type * as lookupBackfill from "../lookupBackfill.js";
import type * as management_auth from "../management/auth.js";
import type * as management_invites from "../management/invites.js";
import type * as management_response from "../management/response.js";
import type * as management_router from "../management/router.js";
import type * as management_store from "../management/store.js";
import type * as mcp from "../mcp.js";
import type * as mcpOps from "../mcpOps.js";
import type * as mfa from "../mfa.js";
import type * as mfaStore from "../mfaStore.js";
import type * as migrations from "../migrations.js";
import type * as migrations_permissions from "../migrations/permissions.js";
import type * as notifications from "../notifications.js";
import type * as oidc_authorize from "../oidc/authorize.js";
import type * as oidc_claims from "../oidc/claims.js";
import type * as oidc_config from "../oidc/config.js";
import type * as oidc_cors from "../oidc/cors.js";
import type * as oidc_denial from "../oidc/denial.js";
import type * as oidc_httpHandlers from "../oidc/httpHandlers.js";
import type * as oidc_issueTokens from "../oidc/issueTokens.js";
import type * as oidc_pkce from "../oidc/pkce.js";
import type * as oidc_redirect from "../oidc/redirect.js";
import type * as oidc_sessionHandlers from "../oidc/sessionHandlers.js";
import type * as oidc_store from "../oidc/store.js";
import type * as oidc_tokenHandler from "../oidc/tokenHandler.js";
import type * as oidc_tokens from "../oidc/tokens.js";
import type * as phoneLogin from "../phoneLogin.js";
import type * as rateLimit from "../rateLimit.js";
import type * as schema_access from "../schema/access.js";
import type * as schema_audit from "../schema/audit.js";
import type * as schema_auth from "../schema/auth.js";
import type * as schema_clients from "../schema/clients.js";
import type * as schema_emails from "../schema/emails.js";
import type * as schema_keys from "../schema/keys.js";
import type * as schema_lookup from "../schema/lookup.js";
import type * as schema_mfa from "../schema/mfa.js";
import type * as schema_migrations from "../schema/migrations.js";
import type * as schema_notifications from "../schema/notifications.js";
import type * as schema_oidc from "../schema/oidc.js";
import type * as schema_phoneLogin from "../schema/phoneLogin.js";
import type * as schema_rateLimit from "../schema/rateLimit.js";
import type * as schema_tenants from "../schema/tenants.js";
import type * as schema_userPrefs from "../schema/userPrefs.js";
import type * as schema_userProfiles from "../schema/userProfiles.js";
import type * as sdk_announcements from "../sdk/announcements.js";
import type * as sdk_notifications from "../sdk/notifications.js";
import type * as sdk_prefs from "../sdk/prefs.js";
import type * as superAdmins from "../superAdmins.js";
import type * as suspension from "../suspension.js";
import type * as tenantInvites from "../tenantInvites.js";
import type * as tenantUsers from "../tenantUsers.js";
import type * as tenants from "../tenants.js";
import type * as userPrefs from "../userPrefs.js";
import type * as userProfiles from "../userProfiles.js";
import type * as users from "../users.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  access: typeof access;
  accessSchema: typeof accessSchema;
  "account/apps": typeof account_apps;
  "account/deletion": typeof account_deletion;
  "account/google": typeof account_google;
  "account/prefs": typeof account_prefs;
  "account/sessions": typeof account_sessions;
  "account/temporary": typeof account_temporary;
  "admin/access": typeof admin_access;
  "admin/accessSchema": typeof admin_accessSchema;
  "admin/announcements": typeof admin_announcements;
  "admin/audit": typeof admin_audit;
  "admin/auth": typeof admin_auth;
  "admin/bulkAccess": typeof admin_bulkAccess;
  "admin/clients": typeof admin_clients;
  "admin/delegated": typeof admin_delegated;
  "admin/entities": typeof admin_entities;
  "admin/grants": typeof admin_grants;
  "admin/invites": typeof admin_invites;
  "admin/keys": typeof admin_keys;
  "admin/notifications": typeof admin_notifications;
  "admin/superAdmins": typeof admin_superAdmins;
  "admin/tenants": typeof admin_tenants;
  "admin/users": typeof admin_users;
  announcements: typeof announcements;
  audit: typeof audit;
  auth: typeof auth;
  authPasskey: typeof authPasskey;
  authPhone: typeof authPhone;
  authSession: typeof authSession;
  backchannel: typeof backchannel;
  bulkAccess: typeof bulkAccess;
  clientAccess: typeof clientAccess;
  clients: typeof clients;
  crons: typeof crons;
  delegatedHttp: typeof delegatedHttp;
  delegatedListing: typeof delegatedListing;
  delegatedScope: typeof delegatedScope;
  delegatedUsers: typeof delegatedUsers;
  "emails/send": typeof emails_send;
  "emails/templates": typeof emails_templates;
  entities: typeof entities;
  grants: typeof grants;
  health: typeof health;
  http: typeof http;
  invites: typeof invites;
  "keyring/actions": typeof keyring_actions;
  "keyring/crypto": typeof keyring_crypto;
  "keyring/policy": typeof keyring_policy;
  "keyring/store": typeof keyring_store;
  legacyPasswords: typeof legacyPasswords;
  "lib/accessSchemaRules": typeof lib_accessSchemaRules;
  "lib/accessStore": typeof lib_accessStore;
  "lib/aesKey": typeof lib_aesKey;
  "lib/appMfa": typeof lib_appMfa;
  "lib/auditLabels": typeof lib_auditLabels;
  "lib/auditRetention": typeof lib_auditRetention;
  "lib/backupCodes": typeof lib_backupCodes;
  "lib/clientIds": typeof lib_clientIds;
  "lib/clientSecret": typeof lib_clientSecret;
  "lib/device": typeof lib_device;
  "lib/emails": typeof lib_emails;
  "lib/errors": typeof lib_errors;
  "lib/googleLogin": typeof lib_googleLogin;
  "lib/grantInput": typeof lib_grantInput;
  "lib/grantVersion": typeof lib_grantVersion;
  "lib/inviteMailer": typeof lib_inviteMailer;
  "lib/inviteText": typeof lib_inviteText;
  "lib/inviteTokens": typeof lib_inviteTokens;
  "lib/ipKey": typeof lib_ipKey;
  "lib/keys": typeof lib_keys;
  "lib/liveSession": typeof lib_liveSession;
  "lib/loginPage": typeof lib_loginPage;
  "lib/lookupState": typeof lib_lookupState;
  "lib/managementScopes": typeof lib_managementScopes;
  "lib/mappers": typeof lib_mappers;
  "lib/mfaCrypto": typeof lib_mfaCrypto;
  "lib/mfaLockout": typeof lib_mfaLockout;
  "lib/mfaPolicy": typeof lib_mfaPolicy;
  "lib/notificationAudience": typeof lib_notificationAudience;
  "lib/passwordReset": typeof lib_passwordReset;
  "lib/rateLimitConfig": typeof lib_rateLimitConfig;
  "lib/redirectUris": typeof lib_redirectUris;
  "lib/sdkAuth": typeof lib_sdkAuth;
  "lib/session": typeof lib_session;
  "lib/totp": typeof lib_totp;
  "lib/userEmails": typeof lib_userEmails;
  "lib/userPrefsRules": typeof lib_userPrefsRules;
  "lib/validators": typeof lib_validators;
  lookupBackfill: typeof lookupBackfill;
  "management/auth": typeof management_auth;
  "management/invites": typeof management_invites;
  "management/response": typeof management_response;
  "management/router": typeof management_router;
  "management/store": typeof management_store;
  mcp: typeof mcp;
  mcpOps: typeof mcpOps;
  mfa: typeof mfa;
  mfaStore: typeof mfaStore;
  migrations: typeof migrations;
  "migrations/permissions": typeof migrations_permissions;
  notifications: typeof notifications;
  "oidc/authorize": typeof oidc_authorize;
  "oidc/claims": typeof oidc_claims;
  "oidc/config": typeof oidc_config;
  "oidc/cors": typeof oidc_cors;
  "oidc/denial": typeof oidc_denial;
  "oidc/httpHandlers": typeof oidc_httpHandlers;
  "oidc/issueTokens": typeof oidc_issueTokens;
  "oidc/pkce": typeof oidc_pkce;
  "oidc/redirect": typeof oidc_redirect;
  "oidc/sessionHandlers": typeof oidc_sessionHandlers;
  "oidc/store": typeof oidc_store;
  "oidc/tokenHandler": typeof oidc_tokenHandler;
  "oidc/tokens": typeof oidc_tokens;
  phoneLogin: typeof phoneLogin;
  rateLimit: typeof rateLimit;
  "schema/access": typeof schema_access;
  "schema/audit": typeof schema_audit;
  "schema/auth": typeof schema_auth;
  "schema/clients": typeof schema_clients;
  "schema/emails": typeof schema_emails;
  "schema/keys": typeof schema_keys;
  "schema/lookup": typeof schema_lookup;
  "schema/mfa": typeof schema_mfa;
  "schema/migrations": typeof schema_migrations;
  "schema/notifications": typeof schema_notifications;
  "schema/oidc": typeof schema_oidc;
  "schema/phoneLogin": typeof schema_phoneLogin;
  "schema/rateLimit": typeof schema_rateLimit;
  "schema/tenants": typeof schema_tenants;
  "schema/userPrefs": typeof schema_userPrefs;
  "schema/userProfiles": typeof schema_userProfiles;
  "sdk/announcements": typeof sdk_announcements;
  "sdk/notifications": typeof sdk_notifications;
  "sdk/prefs": typeof sdk_prefs;
  superAdmins: typeof superAdmins;
  suspension: typeof suspension;
  tenantInvites: typeof tenantInvites;
  tenantUsers: typeof tenantUsers;
  tenants: typeof tenants;
  userPrefs: typeof userPrefs;
  userProfiles: typeof userProfiles;
  users: typeof users;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {
  auth: import("@convex-dev/auth/_generated/component.js").ComponentApi<"auth">;
  authPassword: import("@convex-dev/auth/components/password/_generated/component.js").ComponentApi<"authPassword">;
  authEmail: import("@convex-dev/auth/components/email/_generated/component.js").ComponentApi<"authEmail">;
  authPasskey: import("@convex-dev/auth/components/passkey/_generated/component.js").ComponentApi<"authPasskey">;
  authGoogle: import("@convex-dev/auth/components/google/_generated/component.js").ComponentApi<"authGoogle">;
  resend: import("@convex-dev/resend/_generated/component.js").ComponentApi<"resend">;
  mcp: import("@convex-dev/mcp/_generated/component.js").ComponentApi<"mcp">;
};
