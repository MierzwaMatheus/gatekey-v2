import { anyApi, type ApiFromModules } from "convex/server";
import type * as health from "../health.js";

const fullApi: ApiFromModules<{
  health: typeof health;
}> = anyApi as unknown as ApiFromModules<{
  health: typeof health;
}>;

export const api = fullApi;
export const internal = fullApi;
