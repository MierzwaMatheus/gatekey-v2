/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as accessSchema from "../accessSchema.js";
import type * as audit from "../audit.js";
import type * as auth from "../auth.js";
import type * as authPasskey from "../authPasskey.js";
import type * as authSession from "../authSession.js";
import type * as clients from "../clients.js";
import type * as crons from "../crons.js";
import type * as entities from "../entities.js";
import type * as grants from "../grants.js";
import type * as health from "../health.js";
import type * as http from "../http.js";
import type * as keyring_actions from "../keyring/actions.js";
import type * as keyring_crypto from "../keyring/crypto.js";
import type * as keyring_policy from "../keyring/policy.js";
import type * as keyring_store from "../keyring/store.js";
import type * as lib_accessSchemaRules from "../lib/accessSchemaRules.js";
import type * as lib_auditRetention from "../lib/auditRetention.js";
import type * as lib_clientSecret from "../lib/clientSecret.js";
import type * as lib_errors from "../lib/errors.js";
import type * as lib_keys from "../lib/keys.js";
import type * as lib_mappers from "../lib/mappers.js";
import type * as lib_rateLimitConfig from "../lib/rateLimitConfig.js";
import type * as lib_redirectUris from "../lib/redirectUris.js";
import type * as lib_session from "../lib/session.js";
import type * as lib_validators from "../lib/validators.js";
import type * as oidc_authorize from "../oidc/authorize.js";
import type * as oidc_claims from "../oidc/claims.js";
import type * as oidc_config from "../oidc/config.js";
import type * as oidc_httpHandlers from "../oidc/httpHandlers.js";
import type * as oidc_pkce from "../oidc/pkce.js";
import type * as oidc_redirect from "../oidc/redirect.js";
import type * as oidc_store from "../oidc/store.js";
import type * as oidc_tokens from "../oidc/tokens.js";
import type * as rateLimit from "../rateLimit.js";
import type * as schema_access from "../schema/access.js";
import type * as schema_audit from "../schema/audit.js";
import type * as schema_auth from "../schema/auth.js";
import type * as schema_clients from "../schema/clients.js";
import type * as schema_keys from "../schema/keys.js";
import type * as schema_oidc from "../schema/oidc.js";
import type * as schema_rateLimit from "../schema/rateLimit.js";
import type * as schema_tenants from "../schema/tenants.js";
import type * as schema_userProfiles from "../schema/userProfiles.js";
import type * as tenants from "../tenants.js";
import type * as userProfiles from "../userProfiles.js";
import type * as users from "../users.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  accessSchema: typeof accessSchema;
  audit: typeof audit;
  auth: typeof auth;
  authPasskey: typeof authPasskey;
  authSession: typeof authSession;
  clients: typeof clients;
  crons: typeof crons;
  entities: typeof entities;
  grants: typeof grants;
  health: typeof health;
  http: typeof http;
  "keyring/actions": typeof keyring_actions;
  "keyring/crypto": typeof keyring_crypto;
  "keyring/policy": typeof keyring_policy;
  "keyring/store": typeof keyring_store;
  "lib/accessSchemaRules": typeof lib_accessSchemaRules;
  "lib/auditRetention": typeof lib_auditRetention;
  "lib/clientSecret": typeof lib_clientSecret;
  "lib/errors": typeof lib_errors;
  "lib/keys": typeof lib_keys;
  "lib/mappers": typeof lib_mappers;
  "lib/rateLimitConfig": typeof lib_rateLimitConfig;
  "lib/redirectUris": typeof lib_redirectUris;
  "lib/session": typeof lib_session;
  "lib/validators": typeof lib_validators;
  "oidc/authorize": typeof oidc_authorize;
  "oidc/claims": typeof oidc_claims;
  "oidc/config": typeof oidc_config;
  "oidc/httpHandlers": typeof oidc_httpHandlers;
  "oidc/pkce": typeof oidc_pkce;
  "oidc/redirect": typeof oidc_redirect;
  "oidc/store": typeof oidc_store;
  "oidc/tokens": typeof oidc_tokens;
  rateLimit: typeof rateLimit;
  "schema/access": typeof schema_access;
  "schema/audit": typeof schema_audit;
  "schema/auth": typeof schema_auth;
  "schema/clients": typeof schema_clients;
  "schema/keys": typeof schema_keys;
  "schema/oidc": typeof schema_oidc;
  "schema/rateLimit": typeof schema_rateLimit;
  "schema/tenants": typeof schema_tenants;
  "schema/userProfiles": typeof schema_userProfiles;
  tenants: typeof tenants;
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
  resend: import("@convex-dev/resend/_generated/component.js").ComponentApi<"resend">;
};
