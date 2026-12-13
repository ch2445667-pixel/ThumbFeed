export const PINTEREST_API_BASE = 'https://api.pinterest.com/v5';
export const PINTEREST_SANDBOX_API_BASE = 'https://api-sandbox.pinterest.com/v5';
export const PINTEREST_OAUTH_AUTHORIZE_URL = 'https://www.pinterest.com/oauth/';
export const PINTEREST_OAUTH_TOKEN_URL = 'https://api.pinterest.com/v5/oauth/token';
export const PINTEREST_DEV_PORTAL_URL = 'https://developers.pinterest.com/apps/';

export type PinterestApiEnvironment = 'production' | 'sandbox';
export type PinterestAuthMethod = 'oauth' | 'token';

export function getPinterestApiBase(env?: PinterestApiEnvironment | null): string {
  return env === 'sandbox' ? PINTEREST_SANDBOX_API_BASE : PINTEREST_API_BASE;
}

/**
 * Strictly read-only Pinterest API v5 OAuth scopes.
 * Write scopes (boards:write, pins:write, etc.) are intentionally never requested.
 */
export const PINTEREST_READ_ONLY_SCOPES = [
  'boards:read',
  'pins:read',
  'user_accounts:read',
] as const;

export type PinterestSyncInterval =
  | '15m'
  | '30m'
  | '1h'
  | '6h'
  | '12h'
  | '24h'
  | 'manual';

export const PINTEREST_SYNC_INTERVAL_OPTIONS: Array<{
  value: PinterestSyncInterval;
  label: string;
  ms: number | null;
}> = [
  { value: '15m', label: 'Every 15 minutes', ms: 15 * 60 * 1000 },
  { value: '30m', label: 'Every 30 minutes', ms: 30 * 60 * 1000 },
  { value: '1h', label: 'Every 1 hour', ms: 60 * 60 * 1000 },
  { value: '6h', label: 'Every 6 hours', ms: 6 * 60 * 60 * 1000 },
  { value: '12h', label: 'Every 12 hours', ms: 12 * 60 * 60 * 1000 },
  { value: '24h', label: 'Every 24 hours (Recommended)', ms: 24 * 60 * 60 * 1000 },
  { value: 'manual', label: 'Manual only', ms: null },
];

export function getSyncIntervalMs(interval: PinterestSyncInterval): number | null {
  const found = PINTEREST_SYNC_INTERVAL_OPTIONS.find((opt) => opt.value === interval);
  return found ? found.ms : 24 * 60 * 60 * 1000;
}

export type PinterestGalleryLayout = 'grid' | 'masonry';

export interface PinterestAppCredentialsRecord {
  appId: string;
  appSecret: string;
  redirectUriOverride?: string;
  updatedAt: string;
  updatedBy?: string;
}

export interface PinterestTokenRecord {
  accessToken: string;
  refreshToken?: string;
  tokenType: string;
  scope: string;
  expiresAt: string;
  refreshTokenExpiresAt?: string;
  apiEnvironment?: PinterestApiEnvironment;
  authMethod?: PinterestAuthMethod;
  accountUsername?: string;
  accountName?: string;
  accountProfileImage?: string;
  accountType?: string;
  connectedAt: string;
  lastRefreshedAt?: string;
}

export interface PinterestRateLimitSnapshot {
  limit: number | null;
  remaining: number | null;
  resetSeconds: number | null;
  resetAt: string | null;
  capturedAt: string;
}

export interface PinterestBoardSnapshotMeta {
  boardId: string;
  name: string;
  pinCount?: number;
  boardPinsModifiedAt?: string | null;
  lastSyncedAt: string;
  syncedPinCount: number;
}

export interface PinterestUserPreferences {
  selectedBoardIds: string[];
  autoSyncEnabled: boolean;
  syncInterval: PinterestSyncInterval;
  layout: PinterestGalleryLayout;
  columns: number;
  lastSyncAt?: string | null;
  lastAutoCheckAt?: string | null;
  nextAutoSyncAt?: string | null;
  syncStatus: 'idle' | 'syncing' | 'partial' | 'error';
  lastSyncError?: string | null;
  boardSnapshots?: Record<string, PinterestBoardSnapshotMeta>;
  estimatedRequestsToday: number;
  requestsDayKey: string;
  lastRateLimit?: PinterestRateLimitSnapshot | null;
}

export interface PinterestUserStoredRecord {
  uid: string;
  token?: PinterestTokenRecord | null;
  preferences: PinterestUserPreferences;
  updatedAt: string;
}

export interface PinterestBoard {
  id: string;
  name: string;
  description?: string;
  pinCount: number;
  privacy?: string;
  boardPinsModifiedAt?: string | null;
  coverImageUrl?: string;
  mediaImageUrls?: string[];
  ownerUsername?: string;
  url?: string;
  isSelected?: boolean;
}

export interface PinterestBoardSection {
  id: string;
  name: string;
}

export interface PinterestPin {
  id: string;
  title: string;
  description?: string;
  boardId: string;
  boardIds: string[];
  boardNames: string[];
  boardSectionId?: string;
  imageSmallUrl?: string;
  imageMediumUrl?: string;
  imageLargeUrl?: string;
  imageOriginalUrl: string;
  proxyMediumUrl?: string;
  proxyOriginalUrl?: string;
  width?: number;
  height?: number;
  dominantColor?: string;
  pinUrl: string;
  externalLink?: string;
  createdAt?: string;
}

export type PinterestErrorCode =
  | 'missing_credentials'
  | 'invalid_credentials'
  | 'oauth_denied'
  | 'oauth_state_invalid'
  | 'not_connected'
  | 'token_expired'
  | 'insufficient_permissions'
  | 'rate_limited'
  | 'trial_restriction'
  | 'board_not_found'
  | 'network_error'
  | 'invalid_redirect_uri'
  | 'unknown_error';

export interface PinterestRateLimitInfo {
  estimatedRequestsToday: number;
  requestsDayKey: string;
  lastHeaders: PinterestRateLimitSnapshot | null;
}

export interface PinterestPublicConfigResponse {
  configured: boolean;
  credentialSource: 'env' | 'settings' | 'none';
  maskedAppId?: string;
  redirectUriOverride?: string;
  activeRedirectUri: string;
  knownRedirectUris: {
    current: string;
    development: string;
    shared: string;
    customDomain: string;
  };
  connected: boolean;
  connectionValid?: boolean;
  account?: {
    username?: string;
    name?: string;
    profileImage?: string;
    accountType?: string;
    apiEnvironment?: PinterestApiEnvironment;
    authMethod?: PinterestAuthMethod;
    scope: string;
    connectedAt: string;
    expiresAt: string;
  } | null;
  preferences: PinterestUserPreferences;
  rateLimit: PinterestRateLimitInfo;
  isAdmin: boolean;
  appCredentialsHint?: string;
}

export const DEFAULT_PINTEREST_PREFERENCES: PinterestUserPreferences = {
  selectedBoardIds: [],
  autoSyncEnabled: true,
  syncInterval: '24h',
  layout: 'masonry',
  columns: 4,
  lastSyncAt: null,
  lastAutoCheckAt: null,
  nextAutoSyncAt: null,
  syncStatus: 'idle',
  lastSyncError: null,
  boardSnapshots: {},
  estimatedRequestsToday: 0,
  requestsDayKey: '',
  lastRateLimit: null,
};
