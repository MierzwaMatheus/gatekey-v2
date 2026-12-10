/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as crons from "../crons.js";
import type * as health from "../health.js";
import type * as keyring_actions from "../keyring/actions.js";
import type * as keyring_crypto from "../keyring/crypto.js";
import type * as keyring_policy from "../keyring/policy.js";
import type * as keyring_store from "../keyring/store.js";
import type * as schema_keys from "../schema/keys.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  crons: typeof crons;
  health: typeof health;
  "keyring/actions": typeof keyring_actions;
  "keyring/crypto": typeof keyring_crypto;
  "keyring/policy": typeof keyring_policy;
  "keyring/store": typeof keyring_store;
  "schema/keys": typeof schema_keys;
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
