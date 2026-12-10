import type { Location } from "react-router";

const DEFAULT_AFTER_AUTH = "/admin";

function isSafeRelativePath(path: unknown): path is string {
  return typeof path === "string" && path.startsWith("/") && !path.startsWith("//");
}

export function getRedirectTarget(location: Location, fallback = DEFAULT_AFTER_AUTH): string {
  const state = location.state as { from?: unknown } | null;
  if (isSafeRelativePath(state?.from)) {
    return state.from;
  }
  const params = new URLSearchParams(location.search);
  const fromParam = params.get("from") ?? params.get("redirect");
  if (isSafeRelativePath(fromParam)) {
    return fromParam;
  }
  return fallback;
}
