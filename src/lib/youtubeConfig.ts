import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  downloadJsonFromR2,
  isR2Configured,
  uploadJsonToR2,
  deleteFromR2,
  R2_APP_DATA,
} from './r2';
import { isSafeYouTubeDataApiUrl } from './urlSafety';
import { safeExternalFetch, readResponseTextWithLimit } from './ssrfFetch';

const YOUTUBE_DATA_DIR = path.join(process.cwd(), 'data', 'youtube');
const CONFIG_FILE = path.join(YOUTUBE_DATA_DIR, 'config.json');
const ENCRYPTION_KEY_FILE = path.join(YOUTUBE_DATA_DIR, 'encryption-key.json');

interface EncryptedEnvelope {
  v: 1;
  iv: string;
  tag: string;
  data: string;
}

interface StoredYouTubeConfigRecord {
  apiKey: string;
  updatedAt: string;
  updatedBy?: string;
  lastVerifiedAt?: string;
}

export interface ResolvedYouTubeApiKey {
  apiKey: string;
  source: 'env' | 'settings' | 'none';
  updatedAt?: string | null;
  lastVerifiedAt?: string | null;
}

export interface PublicYouTubeConfigStatus {
  configured: boolean;
  source: 'env' | 'settings' | 'none';
  maskedApiKey: string | null;
  updatedAt: string | null;
  lastVerifiedAt: string | null;
  estimatedQuotaUnitsToday: number;
  quotaDayKey: string;
}

let cachedEncryptionKey: Buffer | null = null;
let cachedConfig: { value: StoredYouTubeConfigRecord | null; loadedAt: number } | null = null;
let quotaCounter = { dayKey: new Date().toISOString().slice(0, 10), units: 0 };

function ensureDir(dirPath: string): void {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true, mode: 0o700 });
  }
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

export function isValidYouTubeApiKeyFormat(raw: string): boolean {
  const trimmed = (raw || '').trim();
  return /^[A-Za-z0-9_-]{20,128}$/.test(trimmed);
}

export function maskApiKey(apiKey?: string | null): string | null {
  const clean = (apiKey || '').trim();
  if (!clean) return null;
  if (clean.length <= 10) return '••••••••';
  return `${clean.slice(0, 6)}••••••${clean.slice(-4)}`;
}

export function recordYouTubeApiQuotaUnits(units = 1): void {
  const today = new Date().toISOString().slice(0, 10);
  if (quotaCounter.dayKey !== today) {
    quotaCounter = { dayKey: today, units: 0 };
  }
  quotaCounter.units += Math.max(1, Math.floor(units));
}

export function getYouTubeApiQuotaSnapshot(): { dayKey: string; units: number } {
  const today = new Date().toISOString().slice(0, 10);
  if (quotaCounter.dayKey !== today) {
    quotaCounter = { dayKey: today, units: 0 };
  }
  return { ...quotaCounter };
}

async function getOrCreateEncryptionKey(): Promise<Buffer> {
  if (cachedEncryptionKey) return cachedEncryptionKey;

  const envSecret = (
    process.env.YOUTUBE_CONFIG_SECRET ||
    process.env.PINTEREST_TOKEN_SECRET ||
    process.env.MCP_SIGNING_SECRET ||
    ''
  ).trim();
  if (envSecret.length >= 16) {
    cachedEncryptionKey = crypto
      .createHash('sha256')
      .update(`thumbfeed-youtube:${envSecret}`)
      .digest();
    return cachedEncryptionKey;
  }

  let stored = readJsonLocal<{ keyHex?: string }>(ENCRYPTION_KEY_FILE);
  if (!stored?.keyHex && isR2Configured()) {
    const r2Key = await downloadJsonFromR2<{ keyHex?: string }>(R2_APP_DATA.YOUTUBE_ENCRYPTION_KEY);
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
    await uploadJsonToR2(R2_APP_DATA.YOUTUBE_ENCRYPTION_KEY, payload).catch(() => {});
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

export async function getYouTubeApiKey(forceRefresh = false): Promise<ResolvedYouTubeApiKey> {
  const envKey = (process.env.YOUTUBE_API_KEY || '').trim();
  if (envKey) {
    return {
      apiKey: envKey,
      source: 'env',
      updatedAt: null,
      lastVerifiedAt: null,
    };
  }

  const now = Date.now();
  if (!forceRefresh && cachedConfig && now - cachedConfig.loadedAt < 15_000) {
    if (cachedConfig.value?.apiKey) {
      return {
        apiKey: cachedConfig.value.apiKey,
        source: 'settings',
        updatedAt: cachedConfig.value.updatedAt || null,
        lastVerifiedAt: cachedConfig.value.lastVerifiedAt || null,
      };
    }
    return { apiKey: '', source: 'none', updatedAt: null, lastVerifiedAt: null };
  }

  let envelope = readJsonLocal<EncryptedEnvelope>(CONFIG_FILE);
  if ((!envelope || envelope.v !== 1) && isR2Configured()) {
    const r2Envelope = await downloadJsonFromR2<EncryptedEnvelope>(R2_APP_DATA.YOUTUBE_CONFIG);
    if (r2Envelope && r2Envelope.v === 1) {
      envelope = r2Envelope;
      writeJsonLocal(CONFIG_FILE, r2Envelope);
    }
  }

  const decrypted = envelope ? await decryptObject<StoredYouTubeConfigRecord>(envelope) : null;
  cachedConfig = { value: decrypted, loadedAt: now };

  if (decrypted?.apiKey) {
    return {
      apiKey: decrypted.apiKey,
      source: 'settings',
      updatedAt: decrypted.updatedAt || null,
      lastVerifiedAt: decrypted.lastVerifiedAt || null,
    };
  }

  return { apiKey: '', source: 'none', updatedAt: null, lastVerifiedAt: null };
}

export async function getPublicYouTubeConfigStatus(
  forceRefresh = false
): Promise<PublicYouTubeConfigStatus> {
  const resolved = await getYouTubeApiKey(forceRefresh);
  const quota = getYouTubeApiQuotaSnapshot();
  return {
    configured: Boolean(resolved.apiKey),
    source: resolved.source,
    maskedApiKey: resolved.source === 'settings' ? maskApiKey(resolved.apiKey) : null,
    updatedAt: resolved.updatedAt || null,
    lastVerifiedAt: resolved.lastVerifiedAt || null,
    estimatedQuotaUnitsToday: quota.units,
    quotaDayKey: quota.dayKey,
  };
}

export async function testYouTubeApiKey(
  candidateKey?: string
): Promise<{ ok: boolean; message: string; source: 'env' | 'settings' | 'candidate' | 'none' }> {
  const cleanCandidate = (candidateKey || '').trim();
  const resolved = cleanCandidate
    ? { apiKey: cleanCandidate, source: 'candidate' as const }
    : await getYouTubeApiKey(true);

  if (!resolved.apiKey) {
    return {
      ok: false,
      message: 'No YouTube Data API v3 key is configured yet.',
      source: 'none',
    };
  }

  if (!isValidYouTubeApiKeyFormat(resolved.apiKey)) {
    return {
      ok: false,
      message: 'API key format appears invalid. Google API keys only contain letters, numbers, hyphens, and underscores.',
      source: resolved.source,
    };
  }

  try {
    const testUrl = 'https://www.googleapis.com/youtube/v3/videos?part=id,statistics&id=dQw4w9WgXcQ';
    const res = await safeExternalFetch(testUrl, {
      allowedUrlCheck: isSafeYouTubeDataApiUrl,
      timeoutMs: 8000,
      headers: {
        'X-Goog-Api-Key': resolved.apiKey,
        Accept: 'application/json',
      },
    });
    recordYouTubeApiQuotaUnits(1);

    const text = await readResponseTextWithLimit(res, 128 * 1024);
    let data: any = null;
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }

    if (res.ok && Array.isArray(data?.items) && data.items.length > 0) {
      if (!cleanCandidate && resolved.source === 'settings' && cachedConfig?.value) {
        const updatedRecord: StoredYouTubeConfigRecord = {
          ...cachedConfig.value,
          lastVerifiedAt: new Date().toISOString(),
        };
        const envelope = await encryptObject(updatedRecord);
        writeJsonLocal(CONFIG_FILE, envelope);
        cachedConfig = { value: updatedRecord, loadedAt: Date.now() };
        if (isR2Configured()) {
          await uploadJsonToR2(R2_APP_DATA.YOUTUBE_CONFIG, envelope).catch(() => {});
        }
      }
      return {
        ok: true,
        message: 'YouTube Data API v3 key verified and active.',
        source: resolved.source,
      };
    }

    const reason = data?.error?.errors?.[0]?.reason || '';
    const apiMessage =
      typeof data?.error?.message === 'string'
        ? data.error.message.replace(resolved.apiKey, '[redacted]').slice(0, 180)
        : '';

    if (reason === 'quotaExceeded' || reason === 'dailyLimitExceeded') {
      return {
        ok: false,
        message: 'YouTube Data API v3 daily quota exceeded for this key.',
        source: resolved.source,
      };
    }
    if (reason === 'accessNotConfigured' || apiMessage.toLowerCase().includes('not been used in project')) {
      return {
        ok: false,
        message: 'YouTube Data API v3 is not enabled for this Google Cloud project.',
        source: resolved.source,
      };
    }
    if (res.status === 400 || res.status === 403) {
      return {
        ok: false,
        message: apiMessage || 'YouTube Data API v3 rejected this key. Check API restrictions and ensure YouTube Data API v3 is enabled.',
        source: resolved.source,
      };
    }

    return {
      ok: false,
      message: apiMessage || `YouTube API returned HTTP ${res.status}.`,
      source: resolved.source,
    };
  } catch {
    return {
      ok: false,
      message: 'Could not reach YouTube Data API v3 right now. Check network connectivity.',
      source: resolved.source,
    };
  }
}

export async function saveYouTubeApiKey(params: {
  apiKey: string;
  updatedBy?: string;
  verifiedAt?: string;
}): Promise<void> {
  const cleanKey = (params.apiKey || '').trim();
  if (!isValidYouTubeApiKeyFormat(cleanKey)) {
    throw new Error('Invalid YouTube Data API v3 key format.');
  }

  const record: StoredYouTubeConfigRecord = {
    apiKey: cleanKey,
    updatedAt: new Date().toISOString(),
    updatedBy: params.updatedBy,
    lastVerifiedAt: params.verifiedAt,
  };

  const envelope = await encryptObject(record);
  writeJsonLocal(CONFIG_FILE, envelope);
  cachedConfig = { value: record, loadedAt: Date.now() };
  if (isR2Configured()) {
    await uploadJsonToR2(R2_APP_DATA.YOUTUBE_CONFIG, envelope).catch(() => {});
  }
}

export async function clearYouTubeApiKey(): Promise<void> {
  removeFileLocal(CONFIG_FILE);
  cachedConfig = { value: null, loadedAt: Date.now() };
  if (isR2Configured()) {
    await deleteFromR2(R2_APP_DATA.YOUTUBE_CONFIG).catch(() => {});
  }
}
