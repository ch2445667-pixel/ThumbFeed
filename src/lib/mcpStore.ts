import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  downloadJsonFromR2,
  isR2Configured,
  R2_APP_DATA,
  uploadJsonToR2,
} from './r2';
import {
  MaskedMcpApiKey,
  McpApiKeyRecord,
  McpAuditLogEntry,
  McpPermission,
  McpPermissionPreset,
  McpServerSettings,
  resolvePresetPermissions,
} from './mcpTypes';

const MCP_DATA_DIR = path.join(process.cwd(), 'data', 'mcp');
const SETTINGS_FILE = path.join(MCP_DATA_DIR, 'settings.json');
const KEYS_FILE = path.join(MCP_DATA_DIR, 'keys.json');
const AUDIT_LOGS_FILE = path.join(MCP_DATA_DIR, 'audit-logs.json');

const STORE_CACHE_TTL_MS = 10 * 1000;
const MAX_AUDIT_LOG_ENTRIES = 500;
const MAX_AUDIT_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const LAST_USED_FLUSH_MS = 15 * 1000;

const DEFAULT_SETTINGS: McpServerSettings = {
  enabled: true,
  allowPublicReadOnly: true,
  defaultRateLimitPerMin: 90,
  allowOriginalImageUrls: true,
  oauthEnabled: true,
  oauthAllowDynamicRegistration: true,
  oauthAllowCimd: true,
  updatedAt: new Date(0).toISOString(),
};

let settingsCache: { value: McpServerSettings; loadedAt: number } | null = null;
let keysCache: { value: McpApiKeyRecord[]; loadedAt: number } | null = null;
let logsCache: { value: McpAuditLogEntry[]; loadedAt: number } | null = null;
let pendingLastUsedFlush = new Map<string, { lastUsedAt: string; inc: number }>();
let lastFlushAt = 0;

function ensureMcpDataDir(): void {
  if (!fs.existsSync(MCP_DATA_DIR)) {
    fs.mkdirSync(MCP_DATA_DIR, { recursive: true, mode: 0o700 });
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
  ensureMcpDataDir();
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), { encoding: 'utf-8', mode: 0o600 });
}

export function hashMcpApiKey(rawKey: string): string {
  return crypto.createHash('sha256').update(rawKey).digest('hex');
}

export function generateMcpApiKeySecret(): {
  plainKey: string;
  keyPrefix: string;
  keyLast4: string;
  keyHash: string;
} {
  const randomPart = crypto.randomBytes(32).toString('base64url');
  const plainKey = `tf_mcp_${randomPart}`;
  return {
    plainKey,
    keyPrefix: plainKey.slice(0, 12),
    keyLast4: plainKey.slice(-4),
    keyHash: hashMcpApiKey(plainKey),
  };
}

export function computeKeyStatus(record: McpApiKeyRecord): 'active' | 'revoked' | 'expired' {
  if (record.revokedAt) return 'revoked';
  if (record.expiresAt) {
    const exp = Date.parse(record.expiresAt);
    if (Number.isFinite(exp) && exp <= Date.now()) return 'expired';
  }
  return 'active';
}

export function maskMcpApiKey(record: McpApiKeyRecord): MaskedMcpApiKey {
  return {
    id: record.id,
    name: record.name,
    keyPrefix: record.keyPrefix,
    keyLast4: record.keyLast4,
    maskedKey: `${record.keyPrefix}••••••••••••••••${record.keyLast4}`,
    ownerUid: record.ownerUid,
    ownerEmail: record.ownerEmail,
    ownerIsAdmin: record.ownerIsAdmin,
    preset: record.preset,
    permissions: record.permissions,
    createdAt: record.createdAt,
    expiresAt: record.expiresAt ?? null,
    lastUsedAt: record.lastUsedAt ?? null,
    revokedAt: record.revokedAt ?? null,
    usageCount: record.usageCount || 0,
    status: computeKeyStatus(record),
  };
}

export async function getMcpSettings(forceRefresh = false): Promise<McpServerSettings> {
  const now = Date.now();
  if (!forceRefresh && settingsCache && now - settingsCache.loadedAt < STORE_CACHE_TTL_MS) {
    return settingsCache.value;
  }

  let settings = readJsonLocal<McpServerSettings>(SETTINGS_FILE);
  if (isR2Configured()) {
    const r2Settings = await downloadJsonFromR2<McpServerSettings>(R2_APP_DATA.MCP_SETTINGS);
    if (r2Settings && typeof r2Settings.enabled === 'boolean') {
      settings = r2Settings;
      writeJsonLocal(SETTINGS_FILE, r2Settings);
    }
  }

  const normalized: McpServerSettings = {
    enabled: typeof settings?.enabled === 'boolean' ? settings.enabled : DEFAULT_SETTINGS.enabled,
    allowPublicReadOnly:
      typeof settings?.allowPublicReadOnly === 'boolean'
        ? settings.allowPublicReadOnly
        : DEFAULT_SETTINGS.allowPublicReadOnly,
    defaultRateLimitPerMin:
      typeof settings?.defaultRateLimitPerMin === 'number' &&
      settings.defaultRateLimitPerMin >= 10 &&
      settings.defaultRateLimitPerMin <= 600
        ? Math.round(settings.defaultRateLimitPerMin)
        : DEFAULT_SETTINGS.defaultRateLimitPerMin,
    allowOriginalImageUrls:
      typeof settings?.allowOriginalImageUrls === 'boolean'
        ? settings.allowOriginalImageUrls
        : DEFAULT_SETTINGS.allowOriginalImageUrls,
    oauthEnabled:
      typeof settings?.oauthEnabled === 'boolean'
        ? settings.oauthEnabled
        : DEFAULT_SETTINGS.oauthEnabled,
    oauthAllowDynamicRegistration:
      typeof settings?.oauthAllowDynamicRegistration === 'boolean'
        ? settings.oauthAllowDynamicRegistration
        : DEFAULT_SETTINGS.oauthAllowDynamicRegistration,
    oauthAllowCimd:
      typeof settings?.oauthAllowCimd === 'boolean'
        ? settings.oauthAllowCimd
        : DEFAULT_SETTINGS.oauthAllowCimd,
    updatedAt: settings?.updatedAt || new Date().toISOString(),
    updatedBy: settings?.updatedBy,
  };

  settingsCache = { value: normalized, loadedAt: now };
  return normalized;
}

export async function updateMcpSettings(
  patch: Partial<
    Pick<
      McpServerSettings,
      | 'enabled'
      | 'allowPublicReadOnly'
      | 'defaultRateLimitPerMin'
      | 'allowOriginalImageUrls'
      | 'oauthEnabled'
      | 'oauthAllowDynamicRegistration'
      | 'oauthAllowCimd'
    >
  >,
  updatedBy: string
): Promise<McpServerSettings> {
  const current = await getMcpSettings(true);
  const next: McpServerSettings = {
    enabled: typeof patch.enabled === 'boolean' ? patch.enabled : current.enabled,
    allowPublicReadOnly:
      typeof patch.allowPublicReadOnly === 'boolean'
        ? patch.allowPublicReadOnly
        : current.allowPublicReadOnly,
    defaultRateLimitPerMin:
      typeof patch.defaultRateLimitPerMin === 'number'
        ? Math.min(Math.max(Math.round(patch.defaultRateLimitPerMin), 10), 600)
        : current.defaultRateLimitPerMin,
    allowOriginalImageUrls:
      typeof patch.allowOriginalImageUrls === 'boolean'
        ? patch.allowOriginalImageUrls
        : current.allowOriginalImageUrls,
    oauthEnabled:
      typeof patch.oauthEnabled === 'boolean' ? patch.oauthEnabled : current.oauthEnabled,
    oauthAllowDynamicRegistration:
      typeof patch.oauthAllowDynamicRegistration === 'boolean'
        ? patch.oauthAllowDynamicRegistration
        : current.oauthAllowDynamicRegistration,
    oauthAllowCimd:
      typeof patch.oauthAllowCimd === 'boolean' ? patch.oauthAllowCimd : current.oauthAllowCimd,
    updatedAt: new Date().toISOString(),
    updatedBy,
  };

  writeJsonLocal(SETTINGS_FILE, next);
  settingsCache = { value: next, loadedAt: Date.now() };
  if (isR2Configured()) {
    await uploadJsonToR2(R2_APP_DATA.MCP_SETTINGS, next).catch(() => {});
  }
  return next;
}

async function loadAllKeys(forceRefresh = false): Promise<McpApiKeyRecord[]> {
  const now = Date.now();
  if (!forceRefresh && keysCache && now - keysCache.loadedAt < STORE_CACHE_TTL_MS) {
    return keysCache.value;
  }

  let keys = readJsonLocal<McpApiKeyRecord[]>(KEYS_FILE);
  if (!Array.isArray(keys)) keys = [];

  if (isR2Configured()) {
    const r2Keys = await downloadJsonFromR2<McpApiKeyRecord[]>(R2_APP_DATA.MCP_KEYS);
    if (Array.isArray(r2Keys)) {
      keys = r2Keys;
      writeJsonLocal(KEYS_FILE, keys);
    }
  }

  keysCache = { value: keys, loadedAt: now };
  return keys;
}

async function saveAllKeys(keys: McpApiKeyRecord[]): Promise<void> {
  writeJsonLocal(KEYS_FILE, keys);
  keysCache = { value: keys, loadedAt: Date.now() };
  if (isR2Configured()) {
    await uploadJsonToR2(R2_APP_DATA.MCP_KEYS, keys).catch(() => {});
  }
}

export async function listMcpKeysForUser(params: {
  uid: string;
  isAdmin: boolean;
}): Promise<MaskedMcpApiKey[]> {
  const all = await loadAllKeys(true);
  const scoped = params.isAdmin ? all : all.filter((k) => k.ownerUid === params.uid);
  return scoped
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
    .map(maskMcpApiKey);
}

export async function createMcpApiKey(input: {
  name: string;
  ownerUid: string;
  ownerEmail: string;
  ownerIsAdmin: boolean;
  preset?: McpPermissionPreset;
  permissions?: McpPermission[];
  expiresAt?: string | null;
}): Promise<{ key: MaskedMcpApiKey; secret: string }> {
  const all = await loadAllKeys(true);
  const preset: McpPermissionPreset = input.preset || 'readonly';
  const permissions = resolvePresetPermissions(preset, input.permissions, input.ownerIsAdmin);
  const { plainKey, keyPrefix, keyLast4, keyHash } = generateMcpApiKeySecret();

  let cleanExpiresAt: string | null = null;
  if (input.expiresAt) {
    const parsed = Date.parse(input.expiresAt);
    if (Number.isFinite(parsed) && parsed > Date.now()) {
      cleanExpiresAt = new Date(parsed).toISOString();
    }
  }

  const record: McpApiKeyRecord = {
    id: `key_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
    name: input.name.trim().slice(0, 80) || 'AI Agent Key',
    keyPrefix,
    keyLast4,
    keyHash,
    ownerUid: input.ownerUid,
    ownerEmail: input.ownerEmail,
    ownerIsAdmin: input.ownerIsAdmin,
    preset,
    permissions,
    createdAt: new Date().toISOString(),
    expiresAt: cleanExpiresAt,
    lastUsedAt: null,
    revokedAt: null,
    usageCount: 0,
  };

  await saveAllKeys([record, ...all]);
  return { key: maskMcpApiKey(record), secret: plainKey };
}

export async function updateMcpApiKey(params: {
  keyId: string;
  actorUid: string;
  actorIsAdmin: boolean;
  action: 'revoke' | 'activate' | 'regenerate' | 'update';
  name?: string;
  preset?: McpPermissionPreset;
  permissions?: McpPermission[];
  expiresAt?: string | null;
}): Promise<{ key: MaskedMcpApiKey; secret?: string } | null> {
  const all = await loadAllKeys(true);
  const idx = all.findIndex((k) => k.id === params.keyId);
  if (idx === -1) return null;

  const existing = all[idx];
  if (!params.actorIsAdmin && existing.ownerUid !== params.actorUid) {
    return null;
  }

  const next = [...all];
  const updated: McpApiKeyRecord = { ...existing };
  let newSecret: string | undefined;

  if (params.action === 'revoke') {
    updated.revokedAt = new Date().toISOString();
  } else if (params.action === 'activate') {
    updated.revokedAt = null;
  } else if (params.action === 'regenerate') {
    const generated = generateMcpApiKeySecret();
    updated.keyPrefix = generated.keyPrefix;
    updated.keyLast4 = generated.keyLast4;
    updated.keyHash = generated.keyHash;
    updated.revokedAt = null;
    newSecret = generated.plainKey;
  }

  if (typeof params.name === 'string' && params.name.trim()) {
    updated.name = params.name.trim().slice(0, 80);
  }

  if (params.preset || params.permissions) {
    const targetPreset = params.preset || updated.preset;
    updated.preset = targetPreset;
    updated.permissions = resolvePresetPermissions(
      targetPreset,
      params.permissions ?? updated.permissions,
      updated.ownerIsAdmin
    );
  }

  if (params.expiresAt !== undefined) {
    if (params.expiresAt === null || params.expiresAt === '') {
      updated.expiresAt = null;
    } else {
      const parsed = Date.parse(params.expiresAt);
      if (Number.isFinite(parsed) && parsed > Date.now()) {
        updated.expiresAt = new Date(parsed).toISOString();
      }
    }
  }

  next[idx] = updated;
  await saveAllKeys(next);
  return {
    key: maskMcpApiKey(updated),
    ...(newSecret ? { secret: newSecret } : {}),
  };
}

export async function deleteMcpApiKey(params: {
  keyId: string;
  actorUid: string;
  actorIsAdmin: boolean;
}): Promise<boolean> {
  const all = await loadAllKeys(true);
  const existing = all.find((k) => k.id === params.keyId);
  if (!existing) return false;
  if (!params.actorIsAdmin && existing.ownerUid !== params.actorUid) return false;
  const next = all.filter((k) => k.id !== params.keyId);
  await saveAllKeys(next);
  return true;
}

export async function verifyMcpBearerToken(rawToken: string): Promise<{
  ok: boolean;
  reason?: 'invalid_format' | 'not_found' | 'revoked' | 'expired' | 'server_disabled';
  record?: McpApiKeyRecord;
  settings?: McpServerSettings;
}> {
  const settings = await getMcpSettings(false);
  if (!settings.enabled) {
    return { ok: false, reason: 'server_disabled', settings };
  }

  if (!rawToken || !rawToken.startsWith('tf_mcp_') || rawToken.length < 32 || rawToken.length > 256) {
    return { ok: false, reason: 'invalid_format', settings };
  }

  const candidateHash = hashMcpApiKey(rawToken);
  const candidateBuf = Buffer.from(candidateHash, 'hex');
  const keys = await loadAllKeys(false);

  let matched: McpApiKeyRecord | undefined;
  for (const k of keys) {
    if (!k.keyHash || k.keyHash.length !== candidateHash.length) continue;
    const storedBuf = Buffer.from(k.keyHash, 'hex');
    if (storedBuf.length === candidateBuf.length && crypto.timingSafeEqual(storedBuf, candidateBuf)) {
      matched = k;
      break;
    }
  }

  if (!matched) {
    return { ok: false, reason: 'not_found', settings };
  }

  if (matched.revokedAt) {
    return { ok: false, reason: 'revoked', settings };
  }

  if (matched.expiresAt) {
    const expMs = Date.parse(matched.expiresAt);
    if (Number.isFinite(expMs) && expMs <= Date.now()) {
      return { ok: false, reason: 'expired', settings };
    }
  }

  // Record usage in memory and flush periodically to avoid heavy disk/R2 writes per RPC call
  const nowIso = new Date().toISOString();
  matched.lastUsedAt = nowIso;
  matched.usageCount = (matched.usageCount || 0) + 1;

  const prev = pendingLastUsedFlush.get(matched.id);
  pendingLastUsedFlush.set(matched.id, {
    lastUsedAt: nowIso,
    inc: (prev?.inc || 0) + 1,
  });

  if (Date.now() - lastFlushAt >= LAST_USED_FLUSH_MS) {
    lastFlushAt = Date.now();
    const updates = new Map(pendingLastUsedFlush);
    pendingLastUsedFlush = new Map();
    void (async () => {
      try {
        const fresh = await loadAllKeys(true);
        let changed = false;
        const merged = fresh.map((item) => {
          const u = updates.get(item.id);
          if (!u) return item;
          changed = true;
          return {
            ...item,
            lastUsedAt: u.lastUsedAt,
            usageCount: (item.usageCount || 0) + u.inc,
          };
        });
        if (changed) {
          await saveAllKeys(merged);
        }
      } catch {}
    })();
  }

  return { ok: true, record: matched, settings };
}

function sanitizeAuditText(text?: string, maxLen = 280): string | undefined {
  if (!text || typeof text !== 'string') return undefined;
  return text
    .replace(/tf_mcp_[A-Za-z0-9_-]+/g, 'tf_mcp_[REDACTED]')
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]')
    .replace(/data:image\/[a-z]+;base64,[A-Za-z0-9+/=]+/gi, '[IMAGE_DATA_OMITTED]')
    .trim()
    .slice(0, maxLen);
}

async function loadAuditLogs(forceRefresh = false): Promise<McpAuditLogEntry[]> {
  const now = Date.now();
  if (!forceRefresh && logsCache && now - logsCache.loadedAt < STORE_CACHE_TTL_MS) {
    return logsCache.value;
  }

  let logs = readJsonLocal<McpAuditLogEntry[]>(AUDIT_LOGS_FILE);
  if (!Array.isArray(logs)) logs = [];

  if (isR2Configured()) {
    const r2Logs = await downloadJsonFromR2<McpAuditLogEntry[]>(R2_APP_DATA.MCP_AUDIT_LOGS);
    if (Array.isArray(r2Logs)) {
      logs = r2Logs;
      writeJsonLocal(AUDIT_LOGS_FILE, logs);
    }
  }

  const cutoff = now - MAX_AUDIT_AGE_MS;
  const pruned = logs
    .filter((entry) => {
      const ts = Date.parse(entry.timestamp);
      return Number.isFinite(ts) && ts >= cutoff;
    })
    .slice(0, MAX_AUDIT_LOG_ENTRIES);

  logsCache = { value: pruned, loadedAt: now };
  return pruned;
}

export async function recordMcpAuditLog(entry: Omit<McpAuditLogEntry, 'id' | 'timestamp'>): Promise<void> {
  try {
    const existing = await loadAuditLogs(false);
    const full: McpAuditLogEntry = {
      id: `log_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`,
      timestamp: new Date().toISOString(),
      keyId: entry.keyId,
      keyName: entry.keyName,
      ownerUid: entry.ownerUid,
      action: entry.action,
      toolName: entry.toolName,
      status: entry.status,
      durationMs: Math.max(0, Math.round(entry.durationMs)),
      ...(entry.affectedIds && entry.affectedIds.length > 0
        ? { affectedIds: entry.affectedIds.slice(0, 30) }
        : {}),
      ...(entry.summary ? { summary: sanitizeAuditText(entry.summary, 280) } : {}),
      ...(entry.error ? { error: sanitizeAuditText(entry.error, 280) } : {}),
    };

    const next = [full, ...existing].slice(0, MAX_AUDIT_LOG_ENTRIES);
    writeJsonLocal(AUDIT_LOGS_FILE, next);
    logsCache = { value: next, loadedAt: Date.now() };
    if (isR2Configured()) {
      uploadJsonToR2(R2_APP_DATA.MCP_AUDIT_LOGS, next).catch(() => {});
    }
  } catch {}
}

export async function queryMcpAuditLogs(params: {
  uid: string;
  isAdmin: boolean;
  search?: string;
  status?: 'all' | 'success' | 'error' | 'denied';
  toolName?: string;
  keyId?: string;
  limit?: number;
}): Promise<McpAuditLogEntry[]> {
  const all = await loadAuditLogs(true);
  let filtered = params.isAdmin ? all : all.filter((l) => l.ownerUid === params.uid);

  if (params.status && params.status !== 'all') {
    filtered = filtered.filter((l) => l.status === params.status);
  }
  if (params.toolName) {
    const t = params.toolName.trim().toLowerCase();
    filtered = filtered.filter((l) => l.toolName.toLowerCase().includes(t));
  }
  if (params.keyId) {
    filtered = filtered.filter((l) => l.keyId === params.keyId);
  }
  if (params.search) {
    const q = params.search.trim().toLowerCase();
    filtered = filtered.filter(
      (l) =>
        l.toolName.toLowerCase().includes(q) ||
        l.keyName.toLowerCase().includes(q) ||
        l.action.toLowerCase().includes(q) ||
        (l.summary || '').toLowerCase().includes(q) ||
        (l.error || '').toLowerCase().includes(q) ||
        (l.affectedIds || []).some((id) => id.toLowerCase().includes(q))
    );
  }

  const limit = Math.min(Math.max(params.limit || 100, 1), 500);
  return filtered.slice(0, limit);
}

export async function clearMcpAuditLogs(params: { uid: string; isAdmin: boolean }): Promise<number> {
  const all = await loadAuditLogs(true);
  const next = params.isAdmin ? [] : all.filter((l) => l.ownerUid !== params.uid);
  const removed = all.length - next.length;
  writeJsonLocal(AUDIT_LOGS_FILE, next);
  logsCache = { value: next, loadedAt: Date.now() };
  if (isR2Configured()) {
    await uploadJsonToR2(R2_APP_DATA.MCP_AUDIT_LOGS, next).catch(() => {});
  }
  return removed;
}
