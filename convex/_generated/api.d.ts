/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as audit from "../audit.js";
import type * as health from "../health.js";
import type * as lib_errors from "../lib/errors.js";
import type * as lib_session from "../lib/session.js";
import type * as lib_validators from "../lib/validators.js";
import type * as schema_audit from "../schema/audit.js";
import type * as schema_clients from "../schema/clients.js";
import type * as schema_tenants from "../schema/tenants.js";
import type * as schema_usersPlaceholder from "../schema/usersPlaceholder.js";
import type * as tenants from "../tenants.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  audit: typeof audit;
  health: typeof health;
  "lib/errors": typeof lib_errors;
  "lib/session": typeof lib_session;
  "lib/validators": typeof lib_validators;
  "schema/audit": typeof schema_audit;
  "schema/clients": typeof schema_clients;
  "schema/tenants": typeof schema_tenants;
  "schema/usersPlaceholder": typeof schema_usersPlaceholder;
  tenants: typeof tenants;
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

export declare const components: {};
