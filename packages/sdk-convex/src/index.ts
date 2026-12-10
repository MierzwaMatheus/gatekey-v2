export {
  createGateKeyAuthConfig,
  gateKeyAuthProvider,
  GateKeyAuthError,
  getAccessFromIdentity,
  hasAccess,
  requireAccess,
  requireAuth,
  type ConvexAuthCtxLike,
  type ConvexUserIdentityLike,
  type DimensionMatch,
  type GateKeyAccessSummary,
  type GateKeyAuthConfigOptions,
  type GateKeyAuthErrorCode,
  type GateKeyAuthProviderOptions,
  type GateKeyCustomJwtProvider,
  type GateKeyGrant,
  type GateKeyGrantDimension,
  type ParsedGateKeyAccess,
  type RequireAccessOptions,
} from "./server";

export { useConvexAuthFromGateKey, type ConvexAuthFromGateKey } from "./react";
