import {
  getPinterestApiBase,
  PINTEREST_OAUTH_AUTHORIZE_URL,
  PINTEREST_OAUTH_TOKEN_URL,
  PINTEREST_READ_ONLY_SCOPES,
  PinterestApiEnvironment,
  PinterestBoard,
  PinterestBoardSection,
  PinterestErrorCode,
  PinterestPin,
  PinterestRateLimitSnapshot,
  PinterestTokenRecord,
} from './pinterestTypes';
import {
  createBatchPinterestMediaProxySigner,
  getPinterestAppCredentials,
  getPinterestUserRecord,
  getUserSessionCache,
  recordPinterestApiRequestUsage,
  savePinterestUserRecord,
} from './pinterestStore';
import { isSafeExternalHttpUrl } from './urlSafety';

export class PinterestApiError extends Error {
  readonly code: PinterestErrorCode;
  readonly status: number;
  readonly retryAfterSeconds?: number;

  constructor(
    message: string,
    code: PinterestErrorCode,
    status = 500,
    retryAfterSeconds?: number
  ) {
    super(message);
    this.name = 'PinterestApiError';
    this.code = code;
    this.status = status;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

const inFlightRequests = new Map<string, Promise<unknown>>();

function runSingleFlight<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const existing = inFlightRequests.get(key) as Promise<T> | undefined;
  if (existing) return existing;
  const promise = fn().finally(() => {
    inFlightRequests.delete(key);
  });
  inFlightRequests.set(key, promise);
  return promise;
}

function parseRateLimitHeaders(headers: Headers): PinterestRateLimitSnapshot | null {
  const rawLimit = headers.get('x-ratelimit-limit');
  const rawRemaining = headers.get('x-ratelimit-remaining');
  const rawReset = headers.get('x-ratelimit-reset');

  if (!rawLimit && !rawRemaining && !rawReset) return null;

  const limit = rawLimit !== null ? Number(rawLimit) : Number.NaN;
  const remaining = rawRemaining !== null ? Number(rawRemaining) : Number.NaN;
  const resetSeconds = rawReset !== null ? Number(rawReset) : Number.NaN;

  const validReset = Number.isFinite(resetSeconds) && resetSeconds >= 0 ? resetSeconds : null;

  return {
    limit: Number.isFinite(limit) ? limit : null,
    remaining: Number.isFinite(remaining) ? remaining : null,
    resetSeconds: validReset,
    resetAt: validReset !== null ? new Date(Date.now() + validReset * 1000).toISOString() : null,
    capturedAt: new Date().toISOString(),
  };
}

function extractRetryAfterSeconds(headers: Headers, rateLimit: PinterestRateLimitSnapshot | null): number | undefined {
  const retryAfter = headers.get('retry-after');
  if (retryAfter) {
    const parsed = Number(retryAfter);
    if (Number.isFinite(parsed) && parsed > 0) return Math.ceil(parsed);
  }
  if (rateLimit?.resetSeconds && rateLimit.resetSeconds > 0) {
    return Math.ceil(rateLimit.resetSeconds);
  }
  return undefined;
}

export function buildPinterestAuthorizeUrl(params: {
  appId: string;
  redirectUri: string;
  state: string;
}): string {
  const url = new URL(PINTEREST_OAUTH_AUTHORIZE_URL);
  url.searchParams.set('client_id', params.appId);
  url.searchParams.set('redirect_uri', params.redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', PINTEREST_READ_ONLY_SCOPES.join(','));
  url.searchParams.set('state', params.state);
  return url.toString();
}

export function buildBasicAuthHeader(appId: string, appSecret: string): string {
  return `Basic ${Buffer.from(`${appId}:${appSecret}`, 'utf-8').toString('base64')}`;
}

interface PinterestTokenApiResponse {
  access_token?: string;
  refresh_token?: string;
  token_type?: string;
  scope?: string;
  expires_in?: number;
  refresh_token_expires_in?: number;
  code?: number;
  message?: string;
  error?: string;
  error_description?: string;
}

export async function exchangePinterestCodeForTokens(params: {
  code: string;
  redirectUri: string;
}): Promise<PinterestTokenRecord> {
  const creds = await getPinterestAppCredentials();
  if (!creds.appId || !creds.appSecret) {
    throw new PinterestApiError(
      'Pinterest App ID and App Secret are not configured.',
      'missing_credentials',
      400
    );
  }

  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code: params.code,
    redirect_uri: params.redirectUri,
  });

  const res = await fetch(PINTEREST_OAUTH_TOKEN_URL, {
    method: 'POST',
    headers: {
      Authorization: buildBasicAuthHeader(creds.appId, creds.appSecret),
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: body.toString(),
    cache: 'no-store',
    signal: AbortSignal.timeout(12_000),
  });

  const json = (await res.json().catch(() => ({}))) as PinterestTokenApiResponse;
  if (!res.ok || !json.access_token) {
    const msg =
      json.error_description ||
      json.message ||
      json.error ||
      `Pinterest token exchange failed (HTTP ${res.status})`;
    const lower = msg.toLowerCase();
    const code: PinterestErrorCode = lower.includes('redirect')
      ? 'invalid_redirect_uri'
      : res.status === 401 || lower.includes('client')
        ? 'invalid_credentials'
        : 'unknown_error';
    throw new PinterestApiError(msg, code, res.status || 400);
  }

  const now = Date.now();
  const expiresInSec = typeof json.expires_in === 'number' && json.expires_in > 0 ? json.expires_in : 3600 * 24 * 30;
  const refreshExpiresSec =
    typeof json.refresh_token_expires_in === 'number' && json.refresh_token_expires_in > 0
      ? json.refresh_token_expires_in
      : undefined;

  return {
    accessToken: json.access_token,
    refreshToken: json.refresh_token,
    tokenType: json.token_type || 'bearer',
    scope: json.scope || PINTEREST_READ_ONLY_SCOPES.join(','),
    expiresAt: new Date(now + expiresInSec * 1000).toISOString(),
    refreshTokenExpiresAt: refreshExpiresSec
      ? new Date(now + refreshExpiresSec * 1000).toISOString()
      : undefined,
    apiEnvironment: 'production',
    authMethod: 'oauth',
    connectedAt: new Date(now).toISOString(),
  };
}

export function parseOAuthCallbackInput(rawInput: string): { code: string; state?: string } {
  const trimmed = (rawInput || '').trim();
  if (!trimmed) {
    throw new PinterestApiError('Paste the redirected callback URL or authorization code.', 'unknown_error', 400);
  }

  if (trimmed.includes('://') || trimmed.includes('?') || trimmed.includes('code=')) {
    let parsed: URL;
    try {
      parsed = trimmed.includes('://')
        ? new URL(trimmed)
        : new URL(`https://placeholder.local/${trimmed.startsWith('?') ? trimmed : `?${trimmed}`}`);
    } catch {
      throw new PinterestApiError('Could not parse the pasted OAuth callback URL.', 'unknown_error', 400);
    }

    const oauthErr = parsed.searchParams.get('error');
    if (oauthErr) {
      const desc = parsed.searchParams.get('error_description');
      throw new PinterestApiError(
        desc || `Pinterest returned an authorization error (${oauthErr}).`,
        oauthErr === 'access_denied' ? 'oauth_denied' : 'unknown_error',
        400
      );
    }

    const code = (parsed.searchParams.get('code') || '').trim();
    const state = (parsed.searchParams.get('state') || '').trim() || undefined;
    if (!code || code.length < 4) {
      throw new PinterestApiError(
        'No authorization code ("code=...") was found in that URL.',
        'unknown_error',
        400
      );
    }
    return { code, state };
  }

  // Raw authorization code pasted directly
  if (trimmed.length < 6 || /\s/.test(trimmed)) {
    throw new PinterestApiError('That does not look like a valid authorization code or callback URL.', 'unknown_error', 400);
  }
  return { code: trimmed };
}

export async function refreshPinterestAccessToken(uid: string): Promise<PinterestTokenRecord> {
  return runSingleFlight(`refresh:${uid}`, async () => {
    const creds = await getPinterestAppCredentials();
    if (!creds.appId || !creds.appSecret) {
      throw new PinterestApiError(
        'Pinterest App credentials are missing.',
        'missing_credentials',
        400
      );
    }

    const userRecord = await getPinterestUserRecord(uid, true);
    const currentToken = userRecord.token;
    if (!currentToken) {
      throw new PinterestApiError('Pinterest account is not connected.', 'not_connected', 401);
    }
    if (!currentToken.refreshToken) {
      throw new PinterestApiError(
        'Pinterest authorization expired and no refresh token is available. Please reconnect your Pinterest account.',
        'token_expired',
        401
      );
    }

    const body = new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: currentToken.refreshToken,
    });

    const res = await fetch(PINTEREST_OAUTH_TOKEN_URL, {
      method: 'POST',
      headers: {
        Authorization: buildBasicAuthHeader(creds.appId, creds.appSecret),
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: body.toString(),
      cache: 'no-store',
      signal: AbortSignal.timeout(12_000),
    });

    const json = (await res.json().catch(() => ({}))) as PinterestTokenApiResponse;
    if (!res.ok || !json.access_token) {
      const msg =
        json.error_description ||
        json.message ||
        'Your Pinterest session has expired or was revoked. Please reconnect Pinterest.';
      throw new PinterestApiError(msg, 'token_expired', 401);
    }

    const now = Date.now();
    const expiresInSec =
      typeof json.expires_in === 'number' && json.expires_in > 0 ? json.expires_in : 3600 * 24 * 30;
    const refreshExpiresSec =
      typeof json.refresh_token_expires_in === 'number' && json.refresh_token_expires_in > 0
        ? json.refresh_token_expires_in
        : undefined;

    const updatedToken: PinterestTokenRecord = {
      ...currentToken,
      accessToken: json.access_token,
      refreshToken: json.refresh_token || currentToken.refreshToken,
      tokenType: json.token_type || currentToken.tokenType,
      scope: json.scope || currentToken.scope,
      expiresAt: new Date(now + expiresInSec * 1000).toISOString(),
      refreshTokenExpiresAt: refreshExpiresSec
        ? new Date(now + refreshExpiresSec * 1000).toISOString()
        : currentToken.refreshTokenExpiresAt,
      lastRefreshedAt: new Date(now).toISOString(),
    };

    await savePinterestUserRecord({
      ...userRecord,
      token: updatedToken,
    });

    return updatedToken;
  });
}

async function getValidAccessTokenContext(uid: string): Promise<{
  accessToken: string;
  apiBase: string;
  hasRefreshToken: boolean;
}> {
  const userRecord = await getPinterestUserRecord(uid);
  const token = userRecord.token;
  if (!token?.accessToken) {
    throw new PinterestApiError('Pinterest account is not connected.', 'not_connected', 401);
  }

  const expiresAtMs = Date.parse(token.expiresAt);
  // Refresh proactively if within 5 minutes of expiry (when a refresh token exists)
  if (
    token.refreshToken &&
    Number.isFinite(expiresAtMs) &&
    expiresAtMs - Date.now() <= 5 * 60 * 1000
  ) {
    const refreshed = await refreshPinterestAccessToken(uid);
    return {
      accessToken: refreshed.accessToken,
      apiBase: getPinterestApiBase(refreshed.apiEnvironment),
      hasRefreshToken: Boolean(refreshed.refreshToken),
    };
  }

  return {
    accessToken: token.accessToken,
    apiBase: getPinterestApiBase(token.apiEnvironment),
    hasRefreshToken: Boolean(token.refreshToken),
  };
}

function classifyPinterestApiHttpError(
  status: number,
  body: { code?: number; message?: string },
  retryAfterSeconds?: number
): PinterestApiError {
  const msg = body.message || `Pinterest API returned HTTP ${status}`;
  const lower = msg.toLowerCase();

  if (status === 429) {
    return new PinterestApiError(
      retryAfterSeconds
        ? `Pinterest API rate limit reached. Try again in ${retryAfterSeconds} seconds.`
        : 'Pinterest API rate limit reached. Please wait a moment and try again.',
      'rate_limited',
      429,
      retryAfterSeconds
    );
  }
  if (status === 401) {
    return new PinterestApiError(
      'Pinterest access token expired or was rejected. Please reconnect Pinterest.',
      'token_expired',
      401
    );
  }
  if (status === 403) {
    if (lower.includes('trial') || lower.includes('sandbox') || lower.includes('approved')) {
      return new PinterestApiError(msg, 'trial_restriction', 403);
    }
    return new PinterestApiError(
      'Insufficient Pinterest permissions (boards:read / pins:read required).',
      'insufficient_permissions',
      403
    );
  }
  if (status === 404) {
    return new PinterestApiError(
      'This Pinterest board could not be found or is no longer accessible.',
      'board_not_found',
      404
    );
  }
  return new PinterestApiError(msg, 'unknown_error', status);
}

async function pinterestFetchJson<T>(
  uid: string,
  pathWithQuery: string,
  options?: { allowTokenRetry?: boolean }
): Promise<{ data: T; rateLimit: PinterestRateLimitSnapshot | null }> {
  const allowRetry = options?.allowTokenRetry !== false;
  const ctx = await getValidAccessTokenContext(uid);
  const token = ctx.accessToken;
  const apiBase = ctx.apiBase;

  const maxAttempts = 3;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    let res: Response;
    try {
      res = await fetch(`${apiBase}${pathWithQuery}`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
        },
        cache: 'no-store',
        signal: AbortSignal.timeout(15_000),
      });
    } catch (err) {
      if (attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 400 * Math.pow(2, attempt - 1)));
        continue;
      }
      throw new PinterestApiError(
        err instanceof Error ? `Network error contacting Pinterest: ${err.message}` : 'Network error contacting Pinterest',
        'network_error',
        503
      );
    }

    const rateLimit = parseRateLimitHeaders(res.headers);
    await recordPinterestApiRequestUsage(uid, rateLimit).catch(() => {});

    if (res.status === 401 && allowRetry && ctx.hasRefreshToken) {
      await refreshPinterestAccessToken(uid);
      return pinterestFetchJson<T>(uid, pathWithQuery, { allowTokenRetry: false });
    }

    if ((res.status >= 500 || res.status === 502 || res.status === 503) && attempt < maxAttempts) {
      await new Promise((r) => setTimeout(r, 450 * Math.pow(2, attempt - 1)));
      continue;
    }

    const json = (await res.json().catch(() => ({}))) as T & { code?: number; message?: string };
    if (!res.ok) {
      const retryAfter = extractRetryAfterSeconds(res.headers, rateLimit);
      throw classifyPinterestApiHttpError(res.status, json, retryAfter);
    }

    return { data: json, rateLimit };
  }

  throw new PinterestApiError('Pinterest API request failed after retries.', 'network_error', 503);
}

interface PinterestUserAccountRaw {
  username?: string;
  account_type?: string;
  profile_image?: string;
  business_name?: string;
}

export async function fetchPinterestUserAccount(
  accessToken: string,
  apiEnvironment: PinterestApiEnvironment = 'production'
): Promise<{
  username?: string;
  name?: string;
  profileImage?: string;
  accountType?: string;
}> {
  const apiBase = getPinterestApiBase(apiEnvironment);
  const res = await fetch(`${apiBase}/user_account`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/json',
    },
    cache: 'no-store',
    signal: AbortSignal.timeout(10_000),
  });

  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { code?: number; message?: string };
    throw classifyPinterestApiHttpError(res.status, body);
  }

  const raw = (await res.json()) as PinterestUserAccountRaw;
  return {
    username: raw.username || undefined,
    name: raw.business_name || raw.username || undefined,
    profileImage: raw.profile_image && isSafeExternalHttpUrl(raw.profile_image) ? raw.profile_image : undefined,
    accountType: raw.account_type || undefined,
  };
}

export async function verifyPinterestAccessToken(params: {
  accessToken: string;
  preferredEnvironment?: PinterestApiEnvironment | 'auto';
}): Promise<{
  apiEnvironment: PinterestApiEnvironment;
  profile: {
    username?: string;
    name?: string;
    profileImage?: string;
    accountType?: string;
  };
  scope: string;
}> {
  const cleanToken = params.accessToken.trim();
  const envsToTry: PinterestApiEnvironment[] =
    params.preferredEnvironment && params.preferredEnvironment !== 'auto'
      ? [params.preferredEnvironment]
      : ['production', 'sandbox'];

  let lastError: PinterestApiError | null = null;

  for (const env of envsToTry) {
    const apiBase = getPinterestApiBase(env);
    let userRes: Response;
    try {
      userRes = await fetch(`${apiBase}/user_account`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${cleanToken}`,
          Accept: 'application/json',
        },
        cache: 'no-store',
        signal: AbortSignal.timeout(12_000),
      });
    } catch (err) {
      lastError = new PinterestApiError(
        err instanceof Error ? `Network error contacting Pinterest: ${err.message}` : 'Network error contacting Pinterest',
        'network_error',
        503
      );
      continue;
    }

    if (userRes.ok) {
      const raw = (await userRes.json().catch(() => ({}))) as PinterestUserAccountRaw;
      const scopeHeader = userRes.headers.get('x-oauth-scopes') || PINTEREST_READ_ONLY_SCOPES.join(',');
      return {
        apiEnvironment: env,
        profile: {
          username: raw.username || undefined,
          name: raw.business_name || raw.username || undefined,
          profileImage:
            raw.profile_image && isSafeExternalHttpUrl(raw.profile_image)
              ? raw.profile_image
              : undefined,
          accountType: raw.account_type || undefined,
        },
        scope: scopeHeader,
      };
    }

    // If user_accounts:read isn't granted on token (403) or endpoint differs, probe /boards?page_size=1
    if (userRes.status === 403) {
      const boardsRes = await fetch(`${apiBase}/boards?page_size=1`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${cleanToken}`,
          Accept: 'application/json',
        },
        cache: 'no-store',
        signal: AbortSignal.timeout(12_000),
      }).catch(() => null);

      if (boardsRes?.ok) {
        return {
          apiEnvironment: env,
          profile: {},
          scope: 'boards:read,pins:read',
        };
      }
    }

    const body = (await userRes.json().catch(() => ({}))) as { code?: number; message?: string };
    lastError = classifyPinterestApiHttpError(userRes.status, body);

    // If token wasn't accepted in production (401), loop automatically tries sandbox when in auto mode
    if (userRes.status !== 401 && envsToTry.length > 1) {
      break;
    }
  }

  throw (
    lastError ||
    new PinterestApiError(
      'Could not verify this Pinterest access token.',
      'token_expired',
      401
    )
  );
}

interface RawPinterestBoard {
  id?: string;
  name?: string;
  description?: string | null;
  pin_count?: number;
  privacy?: string;
  board_pins_modified_at?: string | null;
  media?: {
    image_cover_url?: string | null;
    pin_thumbnail_urls?: string[] | null;
  } | null;
  owner?: { username?: string } | null;
}

interface RawBoardsPage {
  items?: RawPinterestBoard[];
  bookmark?: string | null;
}

export function normalizePinterestBoard(raw: RawPinterestBoard): PinterestBoard | null {
  if (!raw?.id || !raw?.name) return null;
  const rawThumbs = Array.isArray(raw.media?.pin_thumbnail_urls)
    ? raw.media!.pin_thumbnail_urls.filter((u): u is string => typeof u === 'string' && isSafeExternalHttpUrl(u))
    : [];
  const rawCover =
    raw.media?.image_cover_url && isSafeExternalHttpUrl(raw.media.image_cover_url)
      ? raw.media.image_cover_url
      : rawThumbs[0];

  return {
    id: String(raw.id),
    name: String(raw.name),
    description: raw.description ? String(raw.description) : undefined,
    pinCount: typeof raw.pin_count === 'number' && Number.isFinite(raw.pin_count) ? raw.pin_count : 0,
    privacy: raw.privacy ? String(raw.privacy) : undefined,
    boardPinsModifiedAt: raw.board_pins_modified_at || null,
    coverImageUrl: rawCover,
    mediaImageUrls: rawThumbs,
    ownerUsername: raw.owner?.username || undefined,
  };
}

export async function fetchAllPinterestBoards(
  uid: string,
  options?: { forceRefresh?: boolean }
): Promise<{ boards: PinterestBoard[]; rateLimit: PinterestRateLimitSnapshot | null }> {
  const session = getUserSessionCache(uid);
  if (!options?.forceRefresh && session.boards.length > 0 && session.boardsFetchedAt > 0) {
    return { boards: session.boards, rateLimit: null };
  }

  return runSingleFlight(`boards:${uid}`, async () => {
    const boards: PinterestBoard[] = [];
    let bookmark: string | null = null;
    let lastRateLimit: PinterestRateLimitSnapshot | null = null;
    let safetyPages = 0;

    do {
      safetyPages++;
      const qs = new URLSearchParams({ page_size: '250' });
      if (bookmark) qs.set('bookmark', bookmark);
      const { data, rateLimit } = await pinterestFetchJson<RawBoardsPage>(
        uid,
        `/boards?${qs.toString()}`
      );
      if (rateLimit) lastRateLimit = rateLimit;

      for (const rawBoard of data.items || []) {
        const normalized = normalizePinterestBoard(rawBoard);
        if (normalized) boards.push(normalized);
      }

      bookmark = data.bookmark || null;
    } while (bookmark && safetyPages < 40);

    session.boards = boards;
    session.boardsFetchedAt = Date.now();
    return { boards, rateLimit: lastRateLimit };
  });
}

export async function fetchPinterestBoardDetail(
  uid: string,
  boardId: string
): Promise<{ board: PinterestBoard | null; rateLimit: PinterestRateLimitSnapshot | null }> {
  const safeId = encodeURIComponent(boardId.trim());
  const { data, rateLimit } = await pinterestFetchJson<RawPinterestBoard>(
    uid,
    `/boards/${safeId}`
  );
  return { board: normalizePinterestBoard(data), rateLimit };
}

interface RawBoardSectionsPage {
  items?: Array<{ id?: string; name?: string }>;
  bookmark?: string | null;
}

export async function fetchPinterestBoardSections(
  uid: string,
  boardId: string
): Promise<PinterestBoardSection[]> {
  const safeId = encodeURIComponent(boardId.trim());
  const sections: PinterestBoardSection[] = [];
  let bookmark: string | null = null;
  let pages = 0;
  do {
    pages++;
    const qs = new URLSearchParams({ page_size: '250' });
    if (bookmark) qs.set('bookmark', bookmark);
    const { data } = await pinterestFetchJson<RawBoardSectionsPage>(
      uid,
      `/boards/${safeId}/sections?${qs.toString()}`
    );
    for (const s of data.items || []) {
      if (s?.id && s?.name) {
        sections.push({ id: String(s.id), name: String(s.name) });
      }
    }
    bookmark = data.bookmark || null;
  } while (bookmark && pages < 20);
  return sections;
}

interface PinterestImageVariant {
  width?: number;
  height?: number;
  url?: string;
}

export interface RawPinterestPin {
  id?: string;
  title?: string | null;
  description?: string | null;
  alt_text?: string | null;
  link?: string | null;
  board_id?: string | null;
  board_section_id?: string | null;
  dominant_color?: string | null;
  created_at?: string | null;
  media?: {
    media_type?: string;
    images?: Record<string, PinterestImageVariant> | null;
  } | null;
}

interface RawPinsPage {
  items?: RawPinterestPin[];
  bookmark?: string | null;
}

function pickSafeVariantUrl(
  images: Record<string, PinterestImageVariant> | null | undefined,
  keys: string[]
): PinterestImageVariant | null {
  if (!images || typeof images !== 'object') return null;
  for (const key of keys) {
    const v = images[key];
    if (v?.url && isSafeExternalHttpUrl(v.url)) {
      return v;
    }
  }
  return null;
}

export function normalizePinterestPin(
  raw: RawPinterestPin,
  boardId: string,
  boardName: string
): PinterestPin | null {
  if (!raw?.id) return null;
  const images = raw.media?.images || null;

  const original =
    pickSafeVariantUrl(images, ['originals', '1200x', '600x', '400x300', '150x150']) ||
    (images
      ? Object.values(images).find((v) => v?.url && isSafeExternalHttpUrl(v.url)) || null
      : null);

  if (!original?.url) return null;

  const small = pickSafeVariantUrl(images, ['400x300', '150x150', '600x']);
  const medium = pickSafeVariantUrl(images, ['600x', '400x300', '1200x']);
  const large = pickSafeVariantUrl(images, ['1200x', 'originals', '600x']);

  const width =
    typeof original.width === 'number' && original.width > 0
      ? original.width
      : medium?.width || large?.width;
  const height =
    typeof original.height === 'number' && original.height > 0
      ? original.height
      : medium?.height || large?.height;

  const pinId = String(raw.id);
  const titleText = (raw.title || '').trim() || (raw.alt_text || '').trim() || '';
  const descriptionText = (raw.description || '').trim() || undefined;

  return {
    id: pinId,
    title: titleText,
    description: descriptionText,
    boardId,
    boardIds: [boardId],
    boardNames: boardName ? [boardName] : [],
    boardSectionId: raw.board_section_id ? String(raw.board_section_id) : undefined,
    imageSmallUrl: small?.url,
    imageMediumUrl: medium?.url || original.url,
    imageLargeUrl: large?.url || original.url,
    imageOriginalUrl: original.url,
    width,
    height,
    dominantColor: raw.dominant_color || undefined,
    pinUrl: `https://www.pinterest.com/pin/${encodeURIComponent(pinId)}/`,
    externalLink: raw.link && isSafeExternalHttpUrl(raw.link) ? raw.link : undefined,
    createdAt: raw.created_at || undefined,
  };
}

/**
 * Fetches a single page (up to 250 Pins) for a Pinterest board using bookmark cursor pagination.
 * Designed for progressive streaming / incremental loading of 1,500–10,000+ Pin boards.
 */
export async function fetchPinterestBoardPinsPage(params: {
  uid: string;
  boardId: string;
  boardName: string;
  bookmark?: string | null;
  pageSize?: number;
}): Promise<{
  pins: PinterestPin[];
  nextBookmark: string | null;
  hasMore: boolean;
  rateLimit: PinterestRateLimitSnapshot | null;
}> {
  const safeBoardId = encodeURIComponent(params.boardId.trim());
  const pageSize = Math.min(250, Math.max(1, params.pageSize ?? 250));
  const qs = new URLSearchParams({ page_size: String(pageSize) });
  if (params.bookmark) qs.set('bookmark', params.bookmark);

  const flightKey = `pins-page:${params.uid}:${safeBoardId}:${params.bookmark || 'FIRST'}`;
  return runSingleFlight(flightKey, async () => {
    const { data, rateLimit } = await pinterestFetchJson<RawPinsPage>(
      params.uid,
      `/boards/${safeBoardId}/pins?${qs.toString()}`
    );

    const pins: PinterestPin[] = [];
    for (const rawPin of data.items || []) {
      const normalized = normalizePinterestPin(rawPin, params.boardId, params.boardName);
      if (normalized) pins.push(normalized);
    }

    const nextBookmark = data.bookmark || null;
    return {
      pins,
      nextBookmark,
      hasMore: Boolean(nextBookmark),
      rateLimit,
    };
  });
}

/**
 * Deduplicates Pins across multiple boards by Pin ID while merging boardIds & boardNames.
 */
export function mergeAndDedupePins(pinLists: PinterestPin[][]): PinterestPin[] {
  const byId = new Map<string, PinterestPin>();

  for (const list of pinLists) {
    for (const pin of list) {
      if (!pin?.id) continue;
      const existing = byId.get(pin.id);
      if (!existing) {
        byId.set(pin.id, {
          ...pin,
          boardIds: Array.from(new Set(pin.boardIds?.length ? pin.boardIds : [pin.boardId])),
          boardNames: Array.from(new Set(pin.boardNames || [])),
        });
      } else {
        const mergedBoardIds = Array.from(
          new Set([...existing.boardIds, ...(pin.boardIds?.length ? pin.boardIds : [pin.boardId])])
        );
        const mergedBoardNames = Array.from(
          new Set([...existing.boardNames, ...(pin.boardNames || [])])
        );
        byId.set(pin.id, {
          ...existing,
          boardIds: mergedBoardIds,
          boardNames: mergedBoardNames,
          title: existing.title || pin.title,
          description: existing.description || pin.description,
        });
      }
    }
  }

  return Array.from(byId.values());
}

export async function attachPinProxyUrls(pins: PinterestPin[]): Promise<PinterestPin[]> {
  if (pins.length === 0) return pins;
  const signUrl = await createBatchPinterestMediaProxySigner();

  return pins.map((pin) => {
    const medSrc = pin.imageMediumUrl || pin.imageLargeUrl || pin.imageOriginalUrl;
    const origSrc = pin.imageOriginalUrl || pin.imageLargeUrl || pin.imageMediumUrl;
    const proxyMediumUrl = signUrl(medSrc);
    const proxyOriginalUrl = origSrc === medSrc ? proxyMediumUrl : signUrl(origSrc);

    return {
      ...pin,
      ...(proxyMediumUrl ? { proxyMediumUrl } : {}),
      ...(proxyOriginalUrl || proxyMediumUrl
        ? { proxyOriginalUrl: proxyOriginalUrl || proxyMediumUrl }
        : {}),
    };
  });
}
