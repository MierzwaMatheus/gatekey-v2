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
  describeGateKeyError,
  type DescribeGateKeyErrorOptions,
  type GateKeyErrorDescription,
} from "./errors";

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

export {
  createUserManagementClient,
  type DelegatedEntity,
  type DelegatedGrantInput,
  type DelegatedInvite,
  type DelegatedPageOptions,
  type DelegatedUser,
  type UserManagementClientConfig,
} from "./userManagement";

export {
  GateKeyRealtimeProvider,
  useAnnouncementHistory,
  useAnnouncements,
  useGateKeyMutation,
  useGateKeyQuery,
  useNotifications,
  useUserPrefs,
  type GateKeyAnnouncement,
  type GateKeyAnnouncementHistoryItem,
  type GateKeyNotification,
  type GateKeyPrefsPatch,
  type GateKeyRealtimeProviderProps,
  type GateKeyTheme,
  type GateKeyUserPrefs,
} from "./GateKeyRealtimeProvider";

export {
  NotificationBell,
  UserMenu,
  WhatsNew,
  type NotificationBellProps,
  type UserMenuProps,
  type WhatsNewProps,
} from "./components";

export {
  createConvexRealtimeClient,
  GATEKEY_FUNCTIONS,
  type GateKeyRealtimeClient,
} from "./realtime";
