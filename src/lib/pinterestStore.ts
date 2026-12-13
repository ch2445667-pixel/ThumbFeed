import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  downloadJsonFromR2,
  isR2Configured,
  uploadJsonToR2,
  deleteFromR2,
} from './r2';
import { isValidFirebaseUid } from './serverAuth';
import {
  DEFAULT_PINTEREST_PREFERENCES,
  PinterestAppCredentialsRecord,
  PinterestBoard,
  PinterestPin,
  PinterestRateLimitSnapshot,
  PinterestSyncInterval,
  PinterestTokenRecord,
  PinterestUserPreferences,
  PinterestUserStoredRecord,
  getSyncIntervalMs,
} from './pinterestTypes';

const PINTEREST_DATA_DIR = path.join(process.cwd(), 'data', 'pinterest');
const CREDENTIALS_FILE = path.join(PINTEREST_DATA_DIR, 'credentials.json');
const ENCRYPTION_KEY_FILE = path.join(PINTEREST_DATA_DIR, 'encryption-key.json');
const R2_CREDENTIALS_KEY = '_app_data/pinterest/credentials.json';
const R2_ENCRYPTION_KEY = '_app_data/pinterest/encryption-key.json';

interface EncryptedEnvelope {
  v: 1;
  iv: string;
  tag: string;
  data: string;
}

export interface PinterestOAuthStateRecord {
  nonce: string;
  uid: string;
  redirectUri: string;
  origin: string;
  createdAt: number;
  expiresAt: number;
}

export interface PinterestSessionCacheEntry {
  uid: string;
  boards: PinterestBoard[];
  boardsFetchedAt: number;
  pinsByBoardId: Map<string, PinterestPin[]>;
  boardFetchedAt: Map<string, number>;
}

const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;
// Short-lived in-memory session cache (never permanently warehoused to disk/R2)
// Cleared immediately on disconnect, token revocation, or TTL expiration.
const SESSION_CACHE_TTL_MS = 60 * 60 * 1000;
const MAX_CACHED_USERS = 25;

const USER_RECORD_CACHE_TTL_MS = 30_000;
const USAGE_R2_FLUSH_INTERVAL_MS = 60_000;

let cachedEncryptionKey: Buffer | null = null;
let cachedAppCreds: { value: PinterestAppCredentialsRecord | null; loadedAt: number } | null = null;
const userRecordCache = new Map<string, { value: PinterestUserStoredRecord; loadedAt: number }>();
const lastUsageR2FlushAt = new Map<string, number>();
const oauthStateStore = new Map<string, PinterestOAuthStateRecord>();
const sessionDataCache = new Map<string, PinterestSessionCacheEntry>();

function ensureDir(dirPath: string): void {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true, mode: 0o700 });
  }
}

function getUserStateFile(uid: string): string {
  if (!isValidFirebaseUid(uid)) throw new Error('Invalid user UID');
  return path.join(PINTEREST_DATA_DIR, 'users', `${uid}.json`);
}

function getUserStateR2Key(uid: string): string {
  if (!isValidFirebaseUid(uid)) throw new Error('Invalid user UID');
  return `_app_data/pinterest/users/${uid}/state.json`;
}

function readJsonLocal<T>(filePath: string): T | null {
  try {
    if (fs.existsSync(filePath)) {
      return JSON.parse(fs.readFileSync(filePath, 'utf-8')) as T;
    }
  } catch {}
  return null;
}

function writeJsonLocal(filePath: string, data: unknown): void {
  ensureDir(path.dirname(filePath));
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), {
    encoding: 'utf-8',
    mode: 0o600,
  });
}

function removeFileLocal(filePath: string): void {
  try {
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  } catch {}
}

export function getTodayDayKey(now = new Date()): string {
  return now.toISOString().slice(0, 10);
}

/**
 * Derives or loads a 32-byte AES-256-GCM encryption key for OAuth tokens and admin credentials.
 * Uses server environment secret when supplied, otherwise generates and persists a random 256-bit key.
 */
async function getOrCreateEncryptionKey(): Promise<Buffer> {
  if (cachedEncryptionKey) return cachedEncryptionKey;

  const envSecret = (
    process.env.PINTEREST_TOKEN_SECRET ||
    process.env.MCP_SIGNING_SECRET ||
    ''
  ).trim();
  if (envSecret.length >= 16) {
    cachedEncryptionKey = crypto
      .createHash('sha256')
      .update(`thumbfeed-pinterest:${envSecret}`)
      .digest();
    return cachedEncryptionKey;
  }

  let stored = readJsonLocal<{ keyHex?: string }>(ENCRYPTION_KEY_FILE);
  if (!stored?.keyHex && isR2Configured()) {
    const r2Key = await downloadJsonFromR2<{ keyHex?: string }>(R2_ENCRYPTION_KEY);
    if (r2Key?.keyHex && /^[0-9a-f]{64}$/i.test(r2Key.keyHex)) {
      stored = r2Key;
      writeJsonLocal(ENCRYPTION_KEY_FILE, stored);
    }
  }

  if (stored?.keyHex && /^[0-9a-f]{64}$/i.test(stored.keyHex)) {
    cachedEncryptionKey = Buffer.from(stored.keyHex, 'hex');
    return cachedEncryptionKey;
  }

  const freshHex = crypto.randomBytes(32).toString('hex');
  const payload = { keyHex: freshHex, createdAt: new Date().toISOString() };
  writeJsonLocal(ENCRYPTION_KEY_FILE, payload);
  if (isR2Configured()) {
    await uploadJsonToR2(R2_ENCRYPTION_KEY, payload).catch(() => {});
  }
  cachedEncryptionKey = Buffer.from(freshHex, 'hex');
  return cachedEncryptionKey;
}

async function encryptObject(value: unknown): Promise<EncryptedEnvelope> {
  const key = await getOrCreateEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plaintext = Buffer.from(JSON.stringify(value), 'utf-8');
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    v: 1,
    iv: iv.toString('base64url'),
    tag: tag.toString('base64url'),
    data: encrypted.toString('base64url'),
  };
}

async function decryptObject<T>(envelope: unknown): Promise<T | null> {
  if (!envelope || typeof envelope !== 'object') return null;
  const raw = envelope as Partial<EncryptedEnvelope>;
  if (raw.v !== 1 || !raw.iv || !raw.tag || !raw.data) return null;
  try {
    const key = await getOrCreateEncryptionKey();
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      key,
      Buffer.from(raw.iv, 'base64url')
    );
    decipher.setAuthTag(Buffer.from(raw.tag, 'base64url'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(raw.data, 'base64url')),
      decipher.final(),
    ]);
    return JSON.parse(decrypted.toString('utf-8')) as T;
  } catch {
    return null;
  }
}

export interface ResolvedPinterestCredentials {
  appId: string;
  appSecret: string;
  redirectUriOverride?: string;
  source: 'env' | 'settings' | 'none';
}

export async function getPinterestAppCredentials(
  forceRefresh = false
): Promise<ResolvedPinterestCredentials> {
  const envId = (process.env.PINTEREST_APP_ID || '').trim();
  const envSecret = (process.env.PINTEREST_APP_SECRET || '').trim();
  const envRedirect = (process.env.PINTEREST_REDIRECT_URI || '').trim();

  if (envId && envSecret) {
    return {
      appId: envId,
      appSecret: envSecret,
      redirectUriOverride: envRedirect || undefined,
      source: 'env',
    };
  }

  const now = Date.now();
  if (!forceRefresh && cachedAppCreds && now - cachedAppCreds.loadedAt < 15_000) {
    if (cachedAppCreds.value) {
      return {
        appId: cachedAppCreds.value.appId,
        appSecret: cachedAppCreds.value.appSecret,
        redirectUriOverride: cachedAppCreds.value.redirectUriOverride || envRedirect || undefined,
        source: 'settings',
      };
    }
    return { appId: '', appSecret: '', source: 'none' };
  }

  let envelope = readJsonLocal<EncryptedEnvelope>(CREDENTIALS_FILE);
  if (isR2Configured()) {
    const r2Envelope = await downloadJsonFromR2<EncryptedEnvelope>(R2_CREDENTIALS_KEY);
    if (r2Envelope && r2Envelope.v === 1) {
      envelope = r2Envelope;
      writeJsonLocal(CREDENTIALS_FILE, r2Envelope);
    }
  }

  const decrypted = envelope ? await decryptObject<PinterestAppCredentialsRecord>(envelope) : null;
  cachedAppCreds = { value: decrypted, loadedAt: now };

  if (decrypted?.appId && decrypted?.appSecret) {
    return {
      appId: decrypted.appId,
      appSecret: decrypted.appSecret,
      redirectUriOverride: decrypted.redirectUriOverride || envRedirect || undefined,
      source: 'settings',
    };
  }

  return {
    appId: '',
    appSecret: '',
    redirectUriOverride: envRedirect || undefined,
    source: 'none',
  };
}

export async function savePinterestAppCredentials(input: {
  appId: string;
  appSecret: string;
  redirectUriOverride?: string;
  updatedBy: string;
}): Promise<void> {
  const record: PinterestAppCredentialsRecord = {
    appId: input.appId.trim(),
    appSecret: input.appSecret.trim(),
    redirectUriOverride: input.redirectUriOverride?.trim() || undefined,
    updatedAt: new Date().toISOString(),
    updatedBy: input.updatedBy,
  };
  const envelope = await encryptObject(record);
  writeJsonLocal(CREDENTIALS_FILE, envelope);
  if (isR2Configured()) {
    await uploadJsonToR2(R2_CREDENTIALS_KEY, envelope).catch(() => {});
  }
  cachedAppCreds = { value: record, loadedAt: Date.now() };
}

export async function clearPinterestAppCredentials(): Promise<void> {
  removeFileLocal(CREDENTIALS_FILE);
  if (isR2Configured()) {
    await deleteFromR2(R2_CREDENTIALS_KEY).catch(() => {});
  }
  cachedAppCreds = { value: null, loadedAt: Date.now() };
}

function normalizePreferences(raw?: Partial<PinterestUserPreferences>): PinterestUserPreferences {
  const today = getTodayDayKey();
  const validIntervals: PinterestSyncInterval[] = ['15m', '30m', '1h', '6h', '12h', '24h', 'manual'];
  const interval =
    raw?.syncInterval && validIntervals.includes(raw.syncInterval)
      ? raw.syncInterval
      : DEFAULT_PINTEREST_PREFERENCES.syncInterval;

  const sameDay = raw?.requestsDayKey === today;

  return {
    selectedBoardIds: Array.isArray(raw?.selectedBoardIds)
      ? Array.from(new Set(raw.selectedBoardIds.filter((id) => typeof id === 'string' && id.trim().length > 0)))
      : [],
    autoSyncEnabled:
      typeof raw?.autoSyncEnabled === 'boolean'
        ? raw.autoSyncEnabled
        : DEFAULT_PINTEREST_PREFERENCES.autoSyncEnabled,
    syncInterval: interval,
    layout: raw?.layout === 'grid' || raw?.layout === 'masonry' ? raw.layout : 'masonry',
    columns:
      typeof raw?.columns === 'number' && Number.isFinite(raw.columns)
        ? Math.min(6, Math.max(2, Math.round(raw.columns)))
        : 4,
    lastSyncAt: raw?.lastSyncAt ?? null,
    lastAutoCheckAt: raw?.lastAutoCheckAt ?? null,
    nextAutoSyncAt: raw?.nextAutoSyncAt ?? null,
    syncStatus:
      raw?.syncStatus === 'syncing' || raw?.syncStatus === 'partial' || raw?.syncStatus === 'error'
        ? raw.syncStatus
        : 'idle',
    lastSyncError: raw?.lastSyncError ?? null,
    boardSnapshots: raw?.boardSnapshots && typeof raw.boardSnapshots === 'object' ? raw.boardSnapshots : {},
    estimatedRequestsToday: sameDay && typeof raw?.estimatedRequestsToday === 'number'
      ? Math.max(0, raw.estimatedRequestsToday)
      : 0,
    requestsDayKey: today,
    lastRateLimit: raw?.lastRateLimit ?? null,
  };
}

interface PersistedUserEnvelope {
  v: 1;
  uid: string;
  encryptedToken?: EncryptedEnvelope | null;
  preferences: PinterestUserPreferences;
  updatedAt: string;
}

export async function getPinterestUserRecord(
  uid: string,
  forceRefresh = false
): Promise<PinterestUserStoredRecord> {
  if (!isValidFirebaseUid(uid)) throw new Error('Invalid user UID');

  const now = Date.now();
  const cached = userRecordCache.get(uid);
  if (!forceRefresh && cached && now - cached.loadedAt < USER_RECORD_CACHE_TTL_MS) {
    return cached.value;
  }

  let persisted = readJsonLocal<PersistedUserEnvelope>(getUserStateFile(uid));
  if (isR2Configured()) {
    const r2Data = await downloadJsonFromR2<PersistedUserEnvelope>(getUserStateR2Key(uid));
    if (r2Data && r2Data.uid === uid) {
      persisted = r2Data;
      writeJsonLocal(getUserStateFile(uid), r2Data);
    }
  }

  const token = persisted?.encryptedToken
    ? await decryptObject<PinterestTokenRecord>(persisted.encryptedToken)
    : null;

  const record: PinterestUserStoredRecord = {
    uid,
    token,
    preferences: normalizePreferences(persisted?.preferences),
    updatedAt: persisted?.updatedAt || new Date().toISOString(),
  };

  userRecordCache.set(uid, { value: record, loadedAt: now });
  return record;
}

export async function savePinterestUserRecord(record: PinterestUserStoredRecord): Promise<PinterestUserStoredRecord> {
  if (!isValidFirebaseUid(record.uid)) throw new Error('Invalid user UID');

  const normalized: PinterestUserStoredRecord = {
    uid: record.uid,
    token: record.token ?? null,
    preferences: normalizePreferences(record.preferences),
    updatedAt: new Date().toISOString(),
  };

  const encryptedToken = normalized.token ? await encryptObject(normalized.token) : null;
  const persisted: PersistedUserEnvelope = {
    v: 1,
    uid: normalized.uid,
    encryptedToken,
    preferences: normalized.preferences,
    updatedAt: normalized.updatedAt,
  };

  writeJsonLocal(getUserStateFile(normalized.uid), persisted);
  if (isR2Configured()) {
    await uploadJsonToR2(getUserStateR2Key(normalized.uid), persisted).catch(() => {});
  }

  userRecordCache.set(normalized.uid, { value: normalized, loadedAt: Date.now() });
  lastUsageR2FlushAt.set(normalized.uid, Date.now());
  return normalized;
}

export async function updatePinterestUserPreferences(
  uid: string,
  patch: Partial<PinterestUserPreferences>
): Promise<PinterestUserStoredRecord> {
  const existing = await getPinterestUserRecord(uid);
  const merged = normalizePreferences({
    ...existing.preferences,
    ...patch,
  });

  if (patch.syncInterval !== undefined || patch.autoSyncEnabled !== undefined || patch.lastSyncAt !== undefined) {
    const intervalMs = getSyncIntervalMs(merged.syncInterval);
    if (merged.autoSyncEnabled && intervalMs && merged.lastSyncAt) {
      const lastMs = Date.parse(merged.lastSyncAt);
      if (Number.isFinite(lastMs)) {
        merged.nextAutoSyncAt = new Date(lastMs + intervalMs).toISOString();
      }
    } else if (!merged.autoSyncEnabled || !intervalMs) {
      merged.nextAutoSyncAt = null;
    }
  }

  return savePinterestUserRecord({
    ...existing,
    preferences: merged,
  });
}

export async function recordPinterestApiRequestUsage(
  uid: string,
  rateLimit?: PinterestRateLimitSnapshot | null
): Promise<void> {
  if (!isValidFirebaseUid(uid)) return;
  const existing = await getPinterestUserRecord(uid);
  const today = getTodayDayKey();
  const prevCount =
    existing.preferences.requestsDayKey === today
      ? existing.preferences.estimatedRequestsToday
      : 0;

  const updated: PinterestUserStoredRecord = {
    ...existing,
    preferences: {
      ...existing.preferences,
      requestsDayKey: today,
      estimatedRequestsToday: prevCount + 1,
      lastRateLimit: rateLimit ?? existing.preferences.lastRateLimit ?? null,
    },
    updatedAt: new Date().toISOString(),
  };

  // Update in-memory cache immediately so every step / complete call stays coherent
  // without blocking every single paginated API fetch with an extra R2 upload.
  const now = Date.now();
  userRecordCache.set(uid, { value: updated, loadedAt: now });
  const lastFlushed = lastUsageR2FlushAt.get(uid) || 0;
  if (now - lastFlushed >= USAGE_R2_FLUSH_INTERVAL_MS) {
    await savePinterestUserRecord(updated);
  }
}

export async function disconnectPinterestUser(uid: string): Promise<void> {
  if (!isValidFirebaseUid(uid)) throw new Error('Invalid user UID');

  clearUserSessionCache(uid);
  userRecordCache.delete(uid);
  lastUsageR2FlushAt.delete(uid);
  removeFileLocal(getUserStateFile(uid));
  if (isR2Configured()) {
    await deleteFromR2(getUserStateR2Key(uid)).catch(() => {});
  }
}

/**
 * Signed OAuth state creation & single-use consumption (prevents CSRF & replay).
 */
export async function createPinterestOAuthState(params: {
  uid: string;
  redirectUri: string;
  origin: string;
}): Promise<string> {
  // Purge expired states
  const now = Date.now();
  for (const [k, v] of oauthStateStore.entries()) {
    if (v.expiresAt <= now) oauthStateStore.delete(k);
  }

  const nonce = crypto.randomBytes(24).toString('base64url');
  const record: PinterestOAuthStateRecord = {
    nonce,
    uid: params.uid,
    redirectUri: params.redirectUri,
    origin: params.origin,
    createdAt: now,
    expiresAt: now + OAUTH_STATE_TTL_MS,
  };
  oauthStateStore.set(nonce, record);

  // Also sign stateless HMAC payload as resilient backup across hot reloads
  const encKey = await getOrCreateEncryptionKey();
  const payloadB64 = Buffer.from(JSON.stringify(record), 'utf-8').toString('base64url');
  const sig = crypto.createHmac('sha256', encKey).update(payloadB64).digest('base64url');
  return `${payloadB64}.${sig}`;
}

export async function consumePinterestOAuthState(
  rawState: string | null | undefined
): Promise<PinterestOAuthStateRecord | null> {
  if (!rawState || typeof rawState !== 'string') return null;
  const parts = rawState.trim().split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return null;

  try {
    const encKey = await getOrCreateEncryptionKey();
    const expectedSig = crypto.createHmac('sha256', encKey).update(payloadB64).digest();
    const actualSig = Buffer.from(sigB64, 'base64url');
    if (
      expectedSig.length !== actualSig.length ||
      !crypto.timingSafeEqual(expectedSig, actualSig)
    ) {
      return null;
    }

    const parsed = JSON.parse(
      Buffer.from(payloadB64, 'base64url').toString('utf-8')
    ) as PinterestOAuthStateRecord;

    if (!parsed?.nonce || !isValidFirebaseUid(parsed.uid) || !parsed.redirectUri) {
      return null;
    }
    if (Date.now() > parsed.expiresAt) {
      oauthStateStore.delete(parsed.nonce);
      return null;
    }

    // Consume in-memory nonce if present (single-use when same process handles start + callback)
    if (oauthStateStore.has(parsed.nonce)) {
      oauthStateStore.delete(parsed.nonce);
    }

    return parsed;
  } catch {
    return null;
  }
}

/**
 * Short-lived session-only memory cache for boards & pins (strictly isolated per uid).
 * Evicts expired entries and never persists Pinterest pin media/payloads permanently.
 */
export function getUserSessionCache(uid: string): PinterestSessionCacheEntry {
  const now = Date.now();
  const existing = sessionDataCache.get(uid);
  if (existing) {
    // Evict expired boards or pins
    for (const [bId, ts] of existing.boardFetchedAt.entries()) {
      if (now - ts > SESSION_CACHE_TTL_MS) {
        existing.boardFetchedAt.delete(bId);
        existing.pinsByBoardId.delete(bId);
      }
    }
    if (existing.boardsFetchedAt > 0 && now - existing.boardsFetchedAt > SESSION_CACHE_TTL_MS) {
      existing.boards = [];
      existing.boardsFetchedAt = 0;
    }
    return existing;
  }

  if (sessionDataCache.size >= MAX_CACHED_USERS) {
    const oldestKey = sessionDataCache.keys().next().value;
    if (oldestKey) sessionDataCache.delete(oldestKey);
  }

  const created: PinterestSessionCacheEntry = {
    uid,
    boards: [],
    boardsFetchedAt: 0,
    pinsByBoardId: new Map(),
    boardFetchedAt: new Map(),
  };
  sessionDataCache.set(uid, created);
  return created;
}

export function clearUserSessionCache(uid: string): void {
  sessionDataCache.delete(uid);
}

export function clearSelectedBoardPinsFromCache(uid: string, boardId: string): void {
  const entry = sessionDataCache.get(uid);
  if (!entry) return;
  entry.pinsByBoardId.delete(boardId);
  entry.boardFetchedAt.delete(boardId);
}

const PINIMG_PROXY_TTL_MS = 25 * 60 * 60 * 1000;

export function isAllowedPinimgMediaUrl(rawUrl: string): boolean {
  if (!rawUrl || typeof rawUrl !== 'string' || rawUrl.length > 2048) return false;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    const host = parsed.hostname.toLowerCase();
    return host === 'i.pinimg.com' || /^[a-z0-9-]+\.pinimg\.com$/.test(host);
  } catch {
    return false;
  }
}

export async function createBatchPinterestMediaProxySigner(): Promise<
  (rawUrl?: string | null) => string | undefined
> {
  const encKey = await getOrCreateEncryptionKey();
  const exp = String(Date.now() + PINIMG_PROXY_TTL_MS);
  const sigCache = new Map<string, string>();

  return (rawUrl?: string | null): string | undefined => {
    if (!rawUrl || !isAllowedPinimgMediaUrl(rawUrl)) return undefined;
    const trimmed = rawUrl.trim();
    const cached = sigCache.get(trimmed);
    if (cached) return cached;

    const sig = crypto
      .createHmac('sha256', encKey)
      .update(`${exp}\n${trimmed}`)
      .digest('base64url');
    const url = `/api/pinterest/media?u=${encodeURIComponent(trimmed)}&exp=${exp}&sig=${sig}`;
    sigCache.set(trimmed, url);
    return url;
  };
}

export async function signPinterestMediaProxyUrl(rawUrl?: string | null): Promise<string | undefined> {
  if (!rawUrl || !isAllowedPinimgMediaUrl(rawUrl)) return undefined;
  const sign = await createBatchPinterestMediaProxySigner();
  return sign(rawUrl);
}

export async function verifyPinterestMediaProxyParams(params: {
  url: string | null;
  exp: string | null;
  sig: string | null;
}): Promise<string | null> {
  const { url, exp, sig } = params;
  if (!url || !exp || !sig) return null;
  if (!isAllowedPinimgMediaUrl(url)) return null;
  const expMs = Number(exp);
  if (!Number.isFinite(expMs) || expMs <= Date.now()) return null;

  try {
    const encKey = await getOrCreateEncryptionKey();
    const expected = crypto
      .createHmac('sha256', encKey)
      .update(`${exp}\n${url.trim()}`)
      .digest();
    const actual = Buffer.from(sig, 'base64url');
    if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) {
      return null;
    }
    return url.trim();
  } catch {
    return null;
  }
}

