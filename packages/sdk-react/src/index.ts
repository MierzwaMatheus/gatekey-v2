export {
  EMPTY_ACCESS,
  evaluateAccess,
  extractAccessFromClaims,
  type CanOptions,
  type DimensionMatch,
  type GateKeyAccessSummary,
  type GateKeyGrant,
  type GateKeyGrantDimension,
  type ParsedAccess,
} from "./access";

export {
  createMemoryRefreshStore,
  createSessionStorageRefreshStore,
  GateKeyClient,
  GateKeyError,
  type GateKeyClientConfig,
  type GateKeySnapshot,
  type GateKeyStatus,
  type GateKeyUser,
  type RefreshTokenStorage,
} from "./client";

export {
  GateKeyProvider,
  RequireAccess,
  useAccess,
  useGateKey,
  type GateKeyProviderProps,
  type RequireAccessProps,
  type UseAccessResult,
  type UseGateKeyResult,
} from "./GateKeyProvider";

export {
  createJwksKeyResolver,
  decodeTokenClaims,
  verifyIdToken,
  type VerifiedIdTokenPayload,
  type VerifyIdTokenOptions,
} from "./idToken";

export {
  base64UrlEncode,
  computeCodeChallengeS256,
  createAuthState,
  createPkcePair,
  generateRandomString,
  type AuthStatePair,
  type PkcePair,
} from "./pkce";
