import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createLocalJWKSet, JWK, jwtVerify } from 'jose';
import {
  downloadJsonFromR2,
  isR2Configured,
  R2_APP_DATA,
  uploadJsonToR2,
} from './r2';
import {
  MaskedMcpOAuthClient,
  MaskedMcpOAuthGrant,
  MCP_PERMISSION_IDS,
  McpOAuthClientRecord,
  McpOAuthCodeRecord,
  McpOAuthGrantRecord,
  McpPermission,
  NON_ADMIN_ALLOWED_PERMISSIONS,
  OAuthClientRegistrationType,
  OAuthTokenEndpointAuthMethod,
} from './mcpTypes';
import { ExtractedOAuthClientCredentials } from './mcpOAuthHttp';
import { readResponseBufferWithLimit, safeExternalFetch } from './ssrfFetch';
import { isPrivateOrLoopbackHostname } from './urlSafety';

const MCP_DATA_DIR = path.join(process.cwd(), 'data', 'mcp');
const OAUTH_CLIENTS_FILE = path.join(MCP_DATA_DIR, 'oauth-clients.json');
const OAUTH_CODES_FILE = path.join(MCP_DATA_DIR, 'oauth-codes.json');
const OAUTH_GRANTS_FILE = path.join(MCP_DATA_DIR, 'oauth-grants.json');

const STORE_CACHE_TTL_MS = 10 * 1000;
const AUTH_CODE_TTL_MS = 5 * 60 * 1000;
const REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const CIMD_CACHE_TTL_MS = 5 * 60 * 1000;
const CLIENT_JWKS_CACHE_TTL_MS = 5 * 60 * 1000;
const MAX_DYNAMIC_CLIENTS = 100;
const MAX_MANUAL_CLIENTS = 50;
const MAX_CODES = 500;
const MAX_GRANTS = 300;
const ALLOWED_ASYMMETRIC_CLIENT_ALGS = [
  'RS256',
  'RS384',
  'RS512',
  'ES256',
  'ES384',
  'ES512',
  'PS256',
  'PS384',
  'PS512',
] as const;

export type ResolvedAuthMethod = OAuthTokenEndpointAuthMethod | 'private_key_jwt';

export interface ResolvedOAuthClient {
  clientId: string;
  clientName: string;
  registrationType: OAuthClientRegistrationType;
  tokenEndpointAuthMethod: ResolvedAuthMethod;
  supportedAuthMethods: ResolvedAuthMethod[];
  redirectUris: string[];
  allowedPermissions: McpPermission[] | null;
  clientUri?: string;
  logoUri?: string;
  jwksUri?: string;
  jwks?: { keys: JWK[] };
  tokenEndpointAuthSigningAlg?: string;
  enabled: boolean;
  record?: McpOAuthClientRecord;
}

export type ResolveClientFailureReason =
  | 'missing_client_id'
  | 'cimd_disabled'
  | 'cimd_invalid_url'
  | 'cimd_fetch_failed'
  | 'cimd_invalid_metadata'
  | 'unknown_client';

export type ResolveOAuthClientResult =
  | { ok: true; client: ResolvedOAuthClient }
  | { ok: false; reason: ResolveClientFailureReason; detail: string };

let clientsCache: { value: McpOAuthClientRecord[]; loadedAt: number } | null = null;
let codesCache: { value: McpOAuthCodeRecord[]; loadedAt: number } | null = null;
let grantsCache: { value: McpOAuthGrantRecord[]; loadedAt: number } | null = null;
const cimdCache = new Map<string, { value: ResolvedOAuthClient; expiresAt: number }>();
const clientJwksCache = new Map<string, { keys: JWK[]; expiresAt: number }>();
const clientAssertionJtiCache = new Map<string, number>();

function ensureDir(): void {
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
  ensureDir();
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), { encoding: 'utf-8', mode: 0o600 });
}

export function hashOAuthSecret(rawValue: string): string {
  return crypto.createHash('sha256').update(rawValue).digest('hex');
}

export function safeCompareHexHash(expectedHex: string, candidateRaw: string): boolean {
  if (!expectedHex || !candidateRaw) return false;
  const candidateHex = hashOAuthSecret(candidateRaw);
  const a = Buffer.from(expectedHex, 'hex');
  const b = Buffer.from(candidateHex, 'hex');
  return a.length > 0 && a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function isLoopbackHostname(hostname: string): boolean {
  const clean = hostname.trim().toLowerCase();
  return clean === 'localhost' || clean === '127.0.0.1' || clean === '[::1]' || clean === '::1';
}

/**
 * Validates OAuth redirect URIs strictly without wildcard support.
 * Allows:
 * - https:// public URLs (no credentials, no hash fragment, no wildcard '*')
 * - http:// or https:// loopback hosts (localhost, 127.0.0.1, [::1]) per RFC 8252 §7.3
 */
export function validateOAuthRedirectUri(rawUri: string): string | null {
  if (!rawUri || typeof rawUri !== 'string') return null;
  const trimmed = rawUri.trim();
  if (!trimmed || trimmed.length > 2048 || trimmed.includes('*')) {
    return null;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.username || parsed.password || parsed.hash) {
    return null;
  }

  const loopback = isLoopbackHostname(parsed.hostname);
  if (parsed.protocol === 'https:') {
    if (!loopback && isPrivateOrLoopbackHostname(parsed.hostname)) {
      return null;
    }
    return parsed.toString();
  }

  if (parsed.protocol === 'http:' && loopback) {
    return parsed.toString();
  }

  return null;
}

/**
 * Matches a candidate redirect_uri against a registered redirect URI list.
 * Exact match for HTTPS URIs; allows ephemeral loopback ports only for RFC 8252 loopback URIs.
 */
export function matchOAuthRedirectUri(
  requestedUri: string,
  registeredUris: string[]
): string | null {
  const validRequested = validateOAuthRedirectUri(requestedUri);
  if (!validRequested) return null;

  let reqUrl: URL;
  try {
    reqUrl = new URL(validRequested);
  } catch {
    return null;
  }

  for (const reg of registeredUris) {
    const validReg = validateOAuthRedirectUri(reg);
    if (!validReg) continue;
    if (validRequested === validReg) {
      return validRequested;
    }
    try {
      const regUrl = new URL(validReg);
      if (
        isLoopbackHostname(reqUrl.hostname) &&
        isLoopbackHostname(regUrl.hostname) &&
        reqUrl.protocol === regUrl.protocol &&
        reqUrl.hostname.toLowerCase() === regUrl.hostname.toLowerCase() &&
        reqUrl.pathname === regUrl.pathname &&
        reqUrl.search === regUrl.search
      ) {
        return validRequested;
      }
    } catch {
      continue;
    }
  }

  return null;
}

export function verifyPkceS256(codeVerifier: string, expectedChallenge: string): boolean {
  if (
    !codeVerifier ||
    !expectedChallenge ||
    !/^[A-Za-z0-9._~-]{43,128}$/.test(codeVerifier) ||
    !/^[A-Za-z0-9_-]{43,128}$/.test(expectedChallenge)
  ) {
    return false;
  }
  const computed = crypto.createHash('sha256').update(codeVerifier).digest('base64url');
  const a = Buffer.from(computed, 'utf-8');
  const b = Buffer.from(expectedChallenge, 'utf-8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function maskOAuthClient(record: McpOAuthClientRecord): MaskedMcpOAuthClient {
  return {
    id: record.id,
    clientId: record.clientId,
    clientName: record.clientName,
    registrationType: record.registrationType,
    tokenEndpointAuthMethod: record.tokenEndpointAuthMethod,
    hasClientSecret: Boolean(record.clientSecretHash),
    maskedSecret:
      record.clientSecretHash && record.clientSecretPrefix && record.clientSecretLast4
        ? `${record.clientSecretPrefix}••••••••••••${record.clientSecretLast4}`
        : null,
    redirectUris: record.redirectUris,
    allowedPermissions:
      Array.isArray(record.allowedPermissions) && record.allowedPermissions.length > 0
        ? record.allowedPermissions
        : null,
    clientUri: record.clientUri,
    logoUri: record.logoUri,
    ownerUid: record.ownerUid,
    ownerEmail: record.ownerEmail,
    enabled: record.enabled !== false,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    lastUsedAt: record.lastUsedAt ?? null,
  };
}

export function computeGrantStatus(
  grant: McpOAuthGrantRecord
): 'active' | 'revoked' | 'expired' {
  if (grant.revokedAt) return 'revoked';
  const expMs = Date.parse(grant.refreshExpiresAt);
  if (Number.isFinite(expMs) && expMs <= Date.now()) return 'expired';
  return 'active';
}

export function maskOAuthGrant(grant: McpOAuthGrantRecord): MaskedMcpOAuthGrant {
  return {
    id: grant.id,
    clientId: grant.clientId,
    clientName: grant.clientName,
    registrationType: grant.registrationType,
    clientUri: grant.clientUri,
    ownerUid: grant.ownerUid,
    ownerEmail: grant.ownerEmail,
    ownerIsAdmin: grant.ownerIsAdmin,
    resource: grant.resource,
    scopes: grant.scopes,
    permissions: grant.permissions,
    createdAt: grant.createdAt,
    updatedAt: grant.updatedAt,
    lastUsedAt: grant.lastUsedAt ?? null,
    refreshExpiresAt: grant.refreshExpiresAt,
    revokedAt: grant.revokedAt ?? null,
    usageCount: grant.usageCount || 0,
    status: computeGrantStatus(grant),
  };
}

async function loadClients(forceRefresh = false): Promise<McpOAuthClientRecord[]> {
  const now = Date.now();
  if (!forceRefresh && clientsCache && now - clientsCache.loadedAt < STORE_CACHE_TTL_MS) {
    return clientsCache.value;
  }

  let items = readJsonLocal<McpOAuthClientRecord[]>(OAUTH_CLIENTS_FILE);
  if (!Array.isArray(items)) items = [];

  if (isR2Configured()) {
    const r2Items = await downloadJsonFromR2<McpOAuthClientRecord[]>(R2_APP_DATA.MCP_OAUTH_CLIENTS);
    if (Array.isArray(r2Items)) {
      items = r2Items;
      writeJsonLocal(OAUTH_CLIENTS_FILE, items);
    }
  }

  clientsCache = { value: items, loadedAt: now };
  return items;
}

async function saveClients(items: McpOAuthClientRecord[]): Promise<void> {
  writeJsonLocal(OAUTH_CLIENTS_FILE, items);
  clientsCache = { value: items, loadedAt: Date.now() };
  if (isR2Configured()) {
    await uploadJsonToR2(R2_APP_DATA.MCP_OAUTH_CLIENTS, items).catch(() => {});
  }
}

async function loadCodes(forceRefresh = false): Promise<McpOAuthCodeRecord[]> {
  const now = Date.now();
  if (!forceRefresh && codesCache && now - codesCache.loadedAt < 3000) {
    return codesCache.value;
  }

  let items = readJsonLocal<McpOAuthCodeRecord[]>(OAUTH_CODES_FILE);
  if (!Array.isArray(items)) items = [];

  if (isR2Configured()) {
    const r2Items = await downloadJsonFromR2<McpOAuthCodeRecord[]>(R2_APP_DATA.MCP_OAUTH_CODES);
    if (Array.isArray(r2Items)) {
      items = r2Items;
      writeJsonLocal(OAUTH_CODES_FILE, items);
    }
  }

  const pruned = items
    .filter((c) => {
      const exp = Date.parse(c.expiresAt);
      return Number.isFinite(exp) && exp > now - 60_000;
    })
    .slice(0, MAX_CODES);

  codesCache = { value: pruned, loadedAt: now };
  return pruned;
}

async function saveCodes(items: McpOAuthCodeRecord[]): Promise<void> {
  const now = Date.now();
  const pruned = items
    .filter((c) => {
      const exp = Date.parse(c.expiresAt);
      return Number.isFinite(exp) && exp > now - 60_000;
    })
    .slice(0, MAX_CODES);
  writeJsonLocal(OAUTH_CODES_FILE, pruned);
  codesCache = { value: pruned, loadedAt: now };
  if (isR2Configured()) {
    await uploadJsonToR2(R2_APP_DATA.MCP_OAUTH_CODES, pruned).catch(() => {});
  }
}

async function loadGrants(forceRefresh = false): Promise<McpOAuthGrantRecord[]> {
  const now = Date.now();
  if (!forceRefresh && grantsCache && now - grantsCache.loadedAt < STORE_CACHE_TTL_MS) {
    return grantsCache.value;
  }

  let items = readJsonLocal<McpOAuthGrantRecord[]>(OAUTH_GRANTS_FILE);
  if (!Array.isArray(items)) items = [];

  if (isR2Configured()) {
    const r2Items = await downloadJsonFromR2<McpOAuthGrantRecord[]>(R2_APP_DATA.MCP_OAUTH_GRANTS);
    if (Array.isArray(r2Items)) {
      items = r2Items;
      writeJsonLocal(OAUTH_GRANTS_FILE, items);
    }
  }

  const normalized = items.slice(0, MAX_GRANTS);
  grantsCache = { value: normalized, loadedAt: now };
  return normalized;
}

async function saveGrants(items: McpOAuthGrantRecord[]): Promise<void> {
  const pruned = items.slice(0, MAX_GRANTS);
  writeJsonLocal(OAUTH_GRANTS_FILE, pruned);
  grantsCache = { value: pruned, loadedAt: Date.now() };
  if (isR2Configured()) {
    await uploadJsonToR2(R2_APP_DATA.MCP_OAUTH_GRANTS, pruned).catch(() => {});
  }
}

function generateClientSecret(): {
  plainSecret: string;
  prefix: string;
  last4: string;
  hash: string;
} {
  const plainSecret = `tf_cs_${crypto.randomBytes(32).toString('base64url')}`;
  return {
    plainSecret,
    prefix: plainSecret.slice(0, 11),
    last4: plainSecret.slice(-4),
    hash: hashOAuthSecret(plainSecret),
  };
}

function sanitizeOptionalHttpsUrl(raw?: string | null): string | undefined {
  if (!raw || typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 1024) return undefined;
  try {
    const u = new URL(trimmed);
    if (u.protocol === 'https:' && !isPrivateOrLoopbackHostname(u.hostname)) {
      return u.toString();
    }
  } catch {}
  return undefined;
}

export async function listOAuthClientsForUser(params: {
  uid: string;
  isAdmin: boolean;
}): Promise<MaskedMcpOAuthClient[]> {
  const all = await loadClients(true);
  const filtered = params.isAdmin
    ? all
    : all.filter((c) => c.ownerUid === params.uid || c.registrationType === 'dynamic');
  return filtered
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
    .map(maskOAuthClient);
}

export async function createManualOAuthClient(input: {
  clientName: string;
  redirectUris: string[];
  tokenEndpointAuthMethod: OAuthTokenEndpointAuthMethod;
  allowedPermissions?: McpPermission[];
  clientUri?: string;
  ownerUid: string;
  ownerEmail: string;
  ownerIsAdmin: boolean;
}): Promise<{ client: MaskedMcpOAuthClient; clientSecret?: string }> {
  const validUris = Array.from(
    new Set(
      input.redirectUris
        .map(validateOAuthRedirectUri)
        .filter((u): u is string => Boolean(u))
    )
  );
  if (validUris.length === 0) {
    throw new Error('At least one valid callback URL is required (wildcards are not allowed).');
  }

  const all = await loadClients(true);
  const manualCount = all.filter((c) => c.registrationType === 'manual').length;
  if (manualCount >= MAX_MANUAL_CLIENTS) {
    throw new Error('Maximum number of manual OAuth clients reached.');
  }

  const now = new Date().toISOString();
  const clientId = `tf_cid_${crypto.randomBytes(12).toString('hex')}`;
  const needsSecret = input.tokenEndpointAuthMethod !== 'none';
  const secretInfo = needsSecret ? generateClientSecret() : null;

  const allowedSet = new Set<McpPermission>(MCP_PERMISSION_IDS);
  const boundedPerms =
    Array.isArray(input.allowedPermissions) && input.allowedPermissions.length > 0
      ? input.allowedPermissions.filter(
          (p) => allowedSet.has(p) && (input.ownerIsAdmin || NON_ADMIN_ALLOWED_PERMISSIONS.has(p))
        )
      : undefined;

  const record: McpOAuthClientRecord = {
    id: `oc_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
    clientId,
    clientName: input.clientName.trim().slice(0, 100) || 'Custom AI App',
    registrationType: 'manual',
    tokenEndpointAuthMethod: input.tokenEndpointAuthMethod,
    clientSecretHash: secretInfo ? secretInfo.hash : null,
    clientSecretPrefix: secretInfo ? secretInfo.prefix : null,
    clientSecretLast4: secretInfo ? secretInfo.last4 : null,
    redirectUris: validUris.slice(0, 15),
    ...(boundedPerms && boundedPerms.length > 0 ? { allowedPermissions: boundedPerms } : {}),
    clientUri: sanitizeOptionalHttpsUrl(input.clientUri),
    ownerUid: input.ownerUid,
    ownerEmail: input.ownerEmail,
    enabled: true,
    createdAt: now,
    updatedAt: now,
    lastUsedAt: null,
  };

  await saveClients([record, ...all]);
  return {
    client: maskOAuthClient(record),
    ...(secretInfo ? { clientSecret: secretInfo.plainSecret } : {}),
  };
}

export async function createDynamicOAuthClient(input: {
  clientName: string;
  redirectUris: string[];
  tokenEndpointAuthMethod?: OAuthTokenEndpointAuthMethod;
  clientUri?: string;
  logoUri?: string;
  softwareId?: string;
  softwareVersion?: string;
}): Promise<{ record: McpOAuthClientRecord; plainClientSecret?: string }> {
  const validUris = Array.from(
    new Set(
      input.redirectUris
        .map(validateOAuthRedirectUri)
        .filter((u): u is string => Boolean(u))
    )
  );
  if (validUris.length === 0) {
    throw new Error('At least one valid https:// or loopback redirect_uri is required (no wildcards).');
  }

  let all = await loadClients(true);
  const dynamicClients = all.filter((c) => c.registrationType === 'dynamic');
  if (dynamicClients.length >= MAX_DYNAMIC_CLIENTS) {
    // Evict oldest unused dynamic clients without active grants
    const grants = await loadGrants(false);
    const activeClientIds = new Set(
      grants.filter((g) => computeGrantStatus(g) === 'active').map((g) => g.clientId)
    );
    const removable = [...dynamicClients]
      .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))
      .find((c) => !activeClientIds.has(c.clientId));
    if (removable) {
      all = all.filter((c) => c.id !== removable.id);
    } else {
      throw new Error('Dynamic client registration capacity reached.');
    }
  }

  const authMethod: OAuthTokenEndpointAuthMethod =
    input.tokenEndpointAuthMethod === 'client_secret_post' ||
    input.tokenEndpointAuthMethod === 'client_secret_basic'
      ? input.tokenEndpointAuthMethod
      : 'none';

  const secretInfo = authMethod !== 'none' ? generateClientSecret() : null;
  const now = new Date().toISOString();

  const record: McpOAuthClientRecord = {
    id: `oc_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
    clientId: `tf_dcr_${crypto.randomBytes(12).toString('hex')}`,
    clientName: input.clientName.trim().slice(0, 100) || 'MCP OAuth Client',
    registrationType: 'dynamic',
    tokenEndpointAuthMethod: authMethod,
    clientSecretHash: secretInfo ? secretInfo.hash : null,
    clientSecretPrefix: secretInfo ? secretInfo.prefix : null,
    clientSecretLast4: secretInfo ? secretInfo.last4 : null,
    redirectUris: validUris.slice(0, 10),
    clientUri: sanitizeOptionalHttpsUrl(input.clientUri),
    logoUri: sanitizeOptionalHttpsUrl(input.logoUri),
    softwareId: input.softwareId?.trim().slice(0, 80),
    softwareVersion: input.softwareVersion?.trim().slice(0, 40),
    enabled: true,
    createdAt: now,
    updatedAt: now,
    lastUsedAt: null,
  };

  await saveClients([record, ...all]);
  return {
    record,
    ...(secretInfo ? { plainClientSecret: secretInfo.plainSecret } : {}),
  };
}

export async function updateOAuthClient(params: {
  id: string;
  actorUid: string;
  actorIsAdmin: boolean;
  action?: 'update' | 'rotate_secret' | 'enable' | 'disable';
  clientName?: string;
  redirectUris?: string[];
  enabled?: boolean;
  allowedPermissions?: McpPermission[] | null;
}): Promise<{ client: MaskedMcpOAuthClient; clientSecret?: string } | null> {
  const all = await loadClients(true);
  const idx = all.findIndex((c) => c.id === params.id || c.clientId === params.id);
  if (idx === -1) return null;

  const existing = all[idx];
  if (!params.actorIsAdmin && existing.ownerUid !== params.actorUid) {
    return null;
  }

  const next = { ...existing, updatedAt: new Date().toISOString() };
  let newSecret: string | undefined;

  if (params.action === 'enable') next.enabled = true;
  if (params.action === 'disable') next.enabled = false;
  if (typeof params.enabled === 'boolean') next.enabled = params.enabled;

  if (typeof params.clientName === 'string' && params.clientName.trim()) {
    next.clientName = params.clientName.trim().slice(0, 100);
  }

  if (Array.isArray(params.redirectUris)) {
    const validUris = Array.from(
      new Set(
        params.redirectUris
          .map(validateOAuthRedirectUri)
          .filter((u): u is string => Boolean(u))
      )
    );
    if (validUris.length === 0) {
      throw new Error('At least one valid callback URL is required (wildcards are not allowed).');
    }
    next.redirectUris = validUris.slice(0, 15);
  }

  if (params.allowedPermissions !== undefined) {
    if (params.allowedPermissions === null || params.allowedPermissions.length === 0) {
      delete next.allowedPermissions;
    } else {
      const allowedSet = new Set<McpPermission>(MCP_PERMISSION_IDS);
      next.allowedPermissions = params.allowedPermissions.filter(
        (p) => allowedSet.has(p) && (params.actorIsAdmin || NON_ADMIN_ALLOWED_PERMISSIONS.has(p))
      );
    }
  }

  if (params.action === 'rotate_secret') {
    const secretInfo = generateClientSecret();
    if (next.tokenEndpointAuthMethod === 'none') {
      next.tokenEndpointAuthMethod = 'client_secret_post';
    }
    next.clientSecretHash = secretInfo.hash;
    next.clientSecretPrefix = secretInfo.prefix;
    next.clientSecretLast4 = secretInfo.last4;
    newSecret = secretInfo.plainSecret;
  }

  const updatedList = [...all];
  updatedList[idx] = next;
  await saveClients(updatedList);
  return {
    client: maskOAuthClient(next),
    ...(newSecret ? { clientSecret: newSecret } : {}),
  };
}

export async function deleteOAuthClient(params: {
  id: string;
  actorUid: string;
  actorIsAdmin: boolean;
}): Promise<boolean> {
  const all = await loadClients(true);
  const existing = all.find((c) => c.id === params.id || c.clientId === params.id);
  if (!existing) return false;
  if (!params.actorIsAdmin && existing.ownerUid !== params.actorUid) {
    return false;
  }

  const next = all.filter((c) => c.id !== existing.id);
  await saveClients(next);

  // Also revoke any active grants belonging to that client
  const grants = await loadGrants(true);
  const now = new Date().toISOString();
  let grantsChanged = false;
  const nextGrants = grants.map((g) => {
    if (g.clientId === existing.clientId && !g.revokedAt) {
      grantsChanged = true;
      return { ...g, revokedAt: now, updatedAt: now };
    }
    return g;
  });
  if (grantsChanged) {
    await saveGrants(nextGrants);
  }

  return true;
}

function sanitizePublicJwksObject(raw: unknown): { keys: JWK[] } | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const rawKeys = (raw as { keys?: unknown }).keys;
  if (!Array.isArray(rawKeys) || rawKeys.length === 0) return undefined;

  const publicKeys: JWK[] = [];
  for (const item of rawKeys.slice(0, 20)) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const candidate = { ...(item as Record<string, unknown>) };
    if (typeof candidate.kty !== 'string' || !candidate.kty) continue;
    // Strip any accidental private key parameters; reject pure symmetric oct keys
    if (candidate.kty === 'oct') continue;
    delete candidate.d;
    delete candidate.p;
    delete candidate.q;
    delete candidate.dp;
    delete candidate.dq;
    delete candidate.qi;
    delete candidate.k;
    publicKeys.push(candidate as JWK);
  }

  return publicKeys.length > 0 ? { keys: publicKeys } : undefined;
}

function safeNormalizedUrlString(raw: string): string | null {
  try {
    return new URL(raw.trim()).toString();
  } catch {
    return null;
  }
}

export function validateCimdMetadataDocument(
  canonicalId: string,
  doc: Record<string, unknown>
):
  | { ok: true; client: ResolvedOAuthClient }
  | { ok: false; reason: 'cimd_invalid_metadata'; detail: string } {
  let hostLabel = 'client metadata host';
  try {
    hostLabel = new URL(canonicalId).hostname;
  } catch {}

  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) {
    return {
      ok: false,
      reason: 'cimd_invalid_metadata',
      detail: `Client metadata at ${hostLabel} is not a JSON object.`,
    };
  }

  const docClientIdRaw = typeof doc.client_id === 'string' ? doc.client_id.trim() : '';
  const docClientIdNorm = docClientIdRaw ? safeNormalizedUrlString(docClientIdRaw) : null;
  if (!docClientIdRaw || (docClientIdRaw !== canonicalId && docClientIdNorm !== canonicalId)) {
    return {
      ok: false,
      reason: 'cimd_invalid_metadata',
      detail: `Client metadata client_id at ${hostLabel} does not match the requested client_id URL.`,
    };
  }

  const rawRedirects = Array.isArray(doc.redirect_uris) ? doc.redirect_uris : [];
  const redirectUris = Array.from(
    new Set(
      rawRedirects
        .filter((u): u is string => typeof u === 'string')
        .map(validateOAuthRedirectUri)
        .filter((u): u is string => Boolean(u))
    )
  );
  if (redirectUris.length === 0) {
    return {
      ok: false,
      reason: 'cimd_invalid_metadata',
      detail: `Client metadata at ${hostLabel} has no valid redirect_uris.`,
    };
  }

  const jwksUri = typeof doc.jwks_uri === 'string' ? sanitizeOptionalHttpsUrl(doc.jwks_uri) : undefined;
  const inlineJwks = sanitizePublicJwksObject(doc.jwks);

  const primaryMethod =
    typeof doc.token_endpoint_auth_method === 'string'
      ? doc.token_endpoint_auth_method.trim()
      : 'none';
  const declaredSupported = Array.isArray(doc.token_endpoint_auth_methods_supported)
    ? doc.token_endpoint_auth_methods_supported
        .filter((m): m is string => typeof m === 'string')
        .map((m) => m.trim())
    : [];

  const candidateMethods = Array.from(
    new Set([primaryMethod, ...declaredSupported].filter(Boolean))
  );

  // CIMD forbids symmetric shared secrets (client_secret_post/basic/jwt), but allows 'none' and asymmetric 'private_key_jwt'
  const supportedAuthMethods: ResolvedAuthMethod[] = [];
  for (const method of candidateMethods) {
    if (method === 'none') {
      supportedAuthMethods.push('none');
    } else if (method === 'private_key_jwt') {
      if (jwksUri || inlineJwks) {
        supportedAuthMethods.push('private_key_jwt');
      }
    }
  }

  if (supportedAuthMethods.length === 0) {
    const detail = candidateMethods.includes('private_key_jwt')
      ? `Client metadata at ${hostLabel} uses private_key_jwt without a valid HTTPS jwks_uri or public jwks.`
      : `Client metadata at ${hostLabel} does not support CIMD-compatible authentication (none or private_key_jwt).`;
    return {
      ok: false,
      reason: 'cimd_invalid_metadata',
      detail,
    };
  }

  const preferredMethod: ResolvedAuthMethod =
    primaryMethod === 'private_key_jwt' && supportedAuthMethods.includes('private_key_jwt')
      ? 'private_key_jwt'
      : supportedAuthMethods.includes('none')
        ? 'none'
        : supportedAuthMethods[0];

  const signingAlg =
    typeof doc.token_endpoint_auth_signing_alg === 'string' &&
    (ALLOWED_ASYMMETRIC_CLIENT_ALGS as readonly string[]).includes(
      doc.token_endpoint_auth_signing_alg.trim()
    )
      ? doc.token_endpoint_auth_signing_alg.trim()
      : undefined;

  return {
    ok: true,
    client: {
      clientId: canonicalId,
      clientName:
        typeof doc.client_name === 'string' && doc.client_name.trim()
          ? doc.client_name.trim().slice(0, 100)
          : hostLabel,
      registrationType: 'cimd',
      tokenEndpointAuthMethod: preferredMethod,
      supportedAuthMethods,
      redirectUris: redirectUris.slice(0, 15),
      allowedPermissions: null,
      clientUri:
        typeof doc.client_uri === 'string' ? sanitizeOptionalHttpsUrl(doc.client_uri) : undefined,
      logoUri:
        typeof doc.logo_uri === 'string' ? sanitizeOptionalHttpsUrl(doc.logo_uri) : undefined,
      ...(jwksUri ? { jwksUri } : {}),
      ...(inlineJwks ? { jwks: inlineJwks } : {}),
      ...(signingAlg ? { tokenEndpointAuthSigningAlg: signingAlg } : {}),
      enabled: true,
    },
  };
}

export async function resolveCimdClientDetailed(
  clientIdUrl: string
): Promise<ResolveOAuthClientResult> {
  let parsed: URL;
  try {
    parsed = new URL(clientIdUrl.trim());
  } catch {
    return {
      ok: false,
      reason: 'cimd_invalid_url',
      detail: 'Client ID URL is malformed.',
    };
  }

  if (
    parsed.protocol !== 'https:' ||
    parsed.username ||
    parsed.password ||
    parsed.hash ||
    !parsed.pathname ||
    parsed.pathname === '/' ||
    isPrivateOrLoopbackHostname(parsed.hostname)
  ) {
    return {
      ok: false,
      reason: 'cimd_invalid_url',
      detail: 'Client ID metadata URL must use a public https:// endpoint with a non-root path.',
    };
  }

  const canonicalId = parsed.toString();
  const cached = cimdCache.get(canonicalId);
  if (cached && cached.expiresAt > Date.now()) {
    return { ok: true, client: cached.value };
  }

  try {
    const res = await safeExternalFetch(canonicalId, {
      method: 'GET',
      timeoutMs: 6000,
      maxRedirects: 2,
      headers: {
        Accept: 'application/json, application/oauth-client-metadata+json',
        'User-Agent': 'ThumbFeed-MCP-OAuth/1.0',
      },
    });
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      return {
        ok: false,
        reason: 'cimd_fetch_failed',
        detail: `Could not fetch client metadata from ${parsed.hostname} (HTTP ${res.status}).`,
      };
    }

    const buf = await readResponseBufferWithLimit(res, 64 * 1024);
    let doc: Record<string, unknown>;
    try {
      doc = JSON.parse(buf.toString('utf-8')) as Record<string, unknown>;
    } catch {
      return {
        ok: false,
        reason: 'cimd_invalid_metadata',
        detail: `Client metadata from ${parsed.hostname} was not valid JSON.`,
      };
    }

    const validated = validateCimdMetadataDocument(canonicalId, doc);
    if (!validated.ok) {
      return validated;
    }

    cimdCache.set(canonicalId, {
      value: validated.client,
      expiresAt: Date.now() + CIMD_CACHE_TTL_MS,
    });

    return { ok: true, client: validated.client };
  } catch {
    return {
      ok: false,
      reason: 'cimd_fetch_failed',
      detail: `Failed to retrieve client metadata document from ${parsed.hostname}.`,
    };
  }
}

export async function resolveCimdClient(clientIdUrl: string): Promise<ResolvedOAuthClient | null> {
  const result = await resolveCimdClientDetailed(clientIdUrl);
  return result.ok ? result.client : null;
}

export async function resolveOAuthClientDetailed(
  clientId: string,
  options?: { allowCimd?: boolean }
): Promise<ResolveOAuthClientResult> {
  const cleanId = (clientId || '').trim();
  if (!cleanId) {
    return {
      ok: false,
      reason: 'missing_client_id',
      detail: 'Missing client_id parameter.',
    };
  }

  if (cleanId.startsWith('https://')) {
    if (options?.allowCimd === false) {
      return {
        ok: false,
        reason: 'cimd_disabled',
        detail:
          'Client ID Metadata Documents (CIMD) are disabled in ThumbFeed Settings. Enable CIMD or register the client manually.',
      };
    }
    return resolveCimdClientDetailed(cleanId);
  }

  const all = await loadClients(false);
  let matched = all.find((c) => c.clientId === cleanId);
  if (!matched) {
    const fresh = await loadClients(true);
    matched = fresh.find((c) => c.clientId === cleanId);
  }
  if (!matched) {
    const preview = cleanId.length > 48 ? `${cleanId.slice(0, 48)}...` : cleanId;
    return {
      ok: false,
      reason: 'unknown_client',
      detail: `Unknown OAuth client (${preview}). Check that Dynamic Client Registration is enabled or register the client manually in Settings.`,
    };
  }

  return {
    ok: true,
    client: {
      clientId: matched.clientId,
      clientName: matched.clientName,
      registrationType: matched.registrationType,
      tokenEndpointAuthMethod: matched.tokenEndpointAuthMethod,
      supportedAuthMethods: [matched.tokenEndpointAuthMethod],
      redirectUris: matched.redirectUris,
      allowedPermissions:
        Array.isArray(matched.allowedPermissions) && matched.allowedPermissions.length > 0
          ? matched.allowedPermissions
          : null,
      clientUri: matched.clientUri,
      logoUri: matched.logoUri,
      enabled: matched.enabled !== false,
      record: matched,
    },
  };
}

export async function resolveOAuthClient(
  clientId: string,
  options?: { allowCimd?: boolean }
): Promise<ResolvedOAuthClient | null> {
  const result = await resolveOAuthClientDetailed(clientId, options);
  return result.ok ? result.client : null;
}

export function verifyClientSecret(
  client: ResolvedOAuthClient,
  providedSecret?: string | null
): boolean {
  if (client.tokenEndpointAuthMethod === 'none') {
    return true;
  }
  if (!client.record?.clientSecretHash || !providedSecret) {
    return false;
  }
  return safeCompareHexHash(client.record.clientSecretHash, providedSecret);
}

async function fetchClientPublicJwks(
  jwksUri: string,
  forceRefresh = false
): Promise<JWK[] | null> {
  const now = Date.now();
  const cached = clientJwksCache.get(jwksUri);
  if (!forceRefresh && cached && cached.expiresAt > now) {
    return cached.keys;
  }

  try {
    const res = await safeExternalFetch(jwksUri, {
      method: 'GET',
      timeoutMs: 6000,
      maxRedirects: 2,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'ThumbFeed-MCP-OAuth/1.0',
      },
    });
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      return null;
    }
    const buf = await readResponseBufferWithLimit(res, 64 * 1024);
    const parsed = JSON.parse(buf.toString('utf-8')) as unknown;
    const sanitized = sanitizePublicJwksObject(parsed);
    if (!sanitized) return null;
    clientJwksCache.set(jwksUri, {
      keys: sanitized.keys,
      expiresAt: now + CLIENT_JWKS_CACHE_TTL_MS,
    });
    return sanitized.keys;
  } catch {
    return null;
  }
}

function recordAssertionJtiOnce(jti: string, expSeconds: number): boolean {
  const now = Date.now();
  if (clientAssertionJtiCache.size > 1000) {
    for (const [key, expMs] of clientAssertionJtiCache.entries()) {
      if (expMs <= now) clientAssertionJtiCache.delete(key);
    }
  }
  const existingExp = clientAssertionJtiCache.get(jti);
  if (existingExp && existingExp > now) {
    return false;
  }
  const ttlMs = Math.min(Math.max(expSeconds * 1000, now + 60_000), now + 60 * 60 * 1000);
  clientAssertionJtiCache.set(jti, ttlMs);
  return true;
}

export async function verifyOAuthClientAuthentication(params: {
  client: ResolvedOAuthClient;
  creds: Extract<ExtractedOAuthClientCredentials, { ok: true }>;
  expectedAudiences: string[];
}): Promise<{ ok: true } | { ok: false; description: string }> {
  const { client, creds, expectedAudiences } = params;

  if (creds.authMethodUsed === 'private_key_jwt') {
    if (!client.supportedAuthMethods.includes('private_key_jwt') || !creds.clientAssertion) {
      return { ok: false, description: 'Client is not authorized for private_key_jwt authentication' };
    }

    const allowedAlgs = client.tokenEndpointAuthSigningAlg
      ? [client.tokenEndpointAuthSigningAlg]
      : [...ALLOWED_ASYMMETRIC_CLIENT_ALGS];

    const verifyWithKeys = async (keys: JWK[]) => {
      const localSet = createLocalJWKSet({ keys });
      return jwtVerify(creds.clientAssertion!, localSet, {
        issuer: client.clientId,
        subject: client.clientId,
        audience: expectedAudiences,
        algorithms: allowedAlgs,
        clockTolerance: 30,
      });
    };

    let keys: JWK[] | null = client.jwks?.keys ?? null;
    if (!keys && client.jwksUri) {
      keys = await fetchClientPublicJwks(client.jwksUri, false);
    }
    if (!keys || keys.length === 0) {
      return { ok: false, description: 'Unable to load public JWKS keys for client_assertion verification' };
    }

    try {
      let verified;
      try {
        verified = await verifyWithKeys(keys);
      } catch (firstErr: unknown) {
        const code = (firstErr as { code?: string })?.code;
        if (code === 'ERR_JWKS_NO_MATCHING_KEY' && client.jwksUri) {
          const freshKeys = await fetchClientPublicJwks(client.jwksUri, true);
          if (!freshKeys || freshKeys.length === 0) throw firstErr;
          verified = await verifyWithKeys(freshKeys);
        } else {
          throw firstErr;
        }
      }

      const exp = verified.payload.exp;
      if (typeof exp !== 'number' || !Number.isFinite(exp)) {
        return { ok: false, description: 'client_assertion must include an exp claim' };
      }

      const jti = typeof verified.payload.jti === 'string' ? verified.payload.jti.trim() : '';
      if (jti && !recordAssertionJtiOnce(`${client.clientId}:${jti}`, exp)) {
        return { ok: false, description: 'client_assertion jti replay detected' };
      }

      return { ok: true };
    } catch {
      return { ok: false, description: 'Invalid or expired private_key_jwt client_assertion' };
    }
  }

  if (creds.authMethodUsed === 'basic' || creds.authMethodUsed === 'post') {
    const allowsSecret =
      client.supportedAuthMethods.includes('client_secret_basic') ||
      client.supportedAuthMethods.includes('client_secret_post');
    if (!allowsSecret) {
      return { ok: false, description: 'Client secret authentication is not permitted for this client' };
    }
    if (!verifyClientSecret(client, creds.clientSecret)) {
      return { ok: false, description: 'Invalid client credentials' };
    }
    return { ok: true };
  }

  // creds.authMethodUsed === 'none'
  if (!client.supportedAuthMethods.includes('none')) {
    return { ok: false, description: 'Client authentication credentials are required for this client' };
  }
  return { ok: true };
}

export async function issueAuthorizationCode(input: {
  clientId: string;
  clientName: string;
  registrationType: OAuthClientRegistrationType;
  redirectUri: string;
  codeChallenge: string;
  resource: string;
  scopes: string[];
  permissions: McpPermission[];
  ownerUid: string;
  ownerEmail: string;
  ownerIsAdmin: boolean;
}): Promise<string> {
  const plainCode = `tf_oc_${crypto.randomBytes(32).toString('base64url')}`;
  const now = Date.now();
  const record: McpOAuthCodeRecord = {
    id: `oc_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`,
    codeHash: hashOAuthSecret(plainCode),
    clientId: input.clientId,
    clientName: input.clientName,
    registrationType: input.registrationType,
    redirectUri: input.redirectUri,
    codeChallenge: input.codeChallenge,
    codeChallengeMethod: 'S256',
    resource: input.resource,
    scopes: input.scopes,
    permissions: input.permissions,
    ownerUid: input.ownerUid,
    ownerEmail: input.ownerEmail,
    ownerIsAdmin: input.ownerIsAdmin,
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + AUTH_CODE_TTL_MS).toISOString(),
    consumedAt: null,
  };

  const existing = await loadCodes(true);
  await saveCodes([record, ...existing]);
  return plainCode;
}

export async function consumeAuthorizationCode(rawCode: string): Promise<McpOAuthCodeRecord | null> {
  if (!rawCode || !rawCode.startsWith('tf_oc_')) return null;
  const codes = await loadCodes(true);
  const idx = codes.findIndex((c) => safeCompareHexHash(c.codeHash, rawCode));
  if (idx === -1) return null;

  const matched = codes[idx];
  const now = Date.now();
  if (matched.consumedAt || Date.parse(matched.expiresAt) <= now) {
    return null;
  }

  const next = codes.filter((_, i) => i !== idx);
  await saveCodes(next);
  return { ...matched, consumedAt: new Date(now).toISOString() };
}

function generateRefreshToken(): { plainRefreshToken: string; hash: string } {
  const plainRefreshToken = `tf_ort_${crypto.randomBytes(36).toString('base64url')}`;
  return {
    plainRefreshToken,
    hash: hashOAuthSecret(plainRefreshToken),
  };
}

export async function createOAuthGrant(input: {
  clientId: string;
  clientName: string;
  registrationType: OAuthClientRegistrationType;
  clientUri?: string;
  ownerUid: string;
  ownerEmail: string;
  ownerIsAdmin: boolean;
  resource: string;
  scopes: string[];
  permissions: McpPermission[];
}): Promise<{ grant: McpOAuthGrantRecord; refreshToken: string }> {
  const now = Date.now();
  const { plainRefreshToken, hash } = generateRefreshToken();

  const grant: McpOAuthGrantRecord = {
    id: `og_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
    clientId: input.clientId,
    clientName: input.clientName,
    registrationType: input.registrationType,
    clientUri: input.clientUri,
    ownerUid: input.ownerUid,
    ownerEmail: input.ownerEmail,
    ownerIsAdmin: input.ownerIsAdmin,
    resource: input.resource,
    scopes: input.scopes,
    permissions: input.permissions,
    refreshTokenHash: hash,
    createdAt: new Date(now).toISOString(),
    updatedAt: new Date(now).toISOString(),
    lastUsedAt: new Date(now).toISOString(),
    refreshExpiresAt: new Date(now + REFRESH_TOKEN_TTL_MS).toISOString(),
    revokedAt: null,
    usageCount: 0,
  };

  const grants = await loadGrants(true);
  await saveGrants([grant, ...grants]);

  // Update client lastUsedAt if local client exists
  const clients = await loadClients(false);
  const cIdx = clients.findIndex((c) => c.clientId === input.clientId);
  if (cIdx !== -1) {
    const updatedClients = [...clients];
    updatedClients[cIdx] = { ...updatedClients[cIdx], lastUsedAt: new Date(now).toISOString() };
    void saveClients(updatedClients).catch(() => {});
  }

  return { grant, refreshToken: plainRefreshToken };
}

export async function rotateOAuthRefreshToken(params: {
  refreshToken: string;
  clientId: string;
}): Promise<{ grant: McpOAuthGrantRecord; newRefreshToken: string } | null> {
  if (!params.refreshToken || !params.refreshToken.startsWith('tf_ort_')) {
    return null;
  }

  const grants = await loadGrants(true);
  const idx = grants.findIndex((g) => safeCompareHexHash(g.refreshTokenHash, params.refreshToken));
  if (idx === -1) return null;

  const existing = grants[idx];
  if (
    existing.clientId !== params.clientId ||
    existing.revokedAt ||
    Date.parse(existing.refreshExpiresAt) <= Date.now()
  ) {
    return null;
  }

  const now = Date.now();
  const { plainRefreshToken, hash } = generateRefreshToken();
  const updated: McpOAuthGrantRecord = {
    ...existing,
    refreshTokenHash: hash,
    updatedAt: new Date(now).toISOString(),
    lastUsedAt: new Date(now).toISOString(),
    refreshExpiresAt: new Date(now + REFRESH_TOKEN_TTL_MS).toISOString(),
  };

  const next = [...grants];
  next[idx] = updated;
  await saveGrants(next);
  return { grant: updated, newRefreshToken: plainRefreshToken };
}

export async function getOAuthGrantById(
  grantId: string,
  forceRefresh = false
): Promise<McpOAuthGrantRecord | null> {
  const grants = await loadGrants(forceRefresh);
  return grants.find((g) => g.id === grantId) || null;
}

export async function markOAuthGrantUsed(grantId: string): Promise<void> {
  try {
    const grants = await loadGrants(false);
    const idx = grants.findIndex((g) => g.id === grantId);
    if (idx === -1) return;
    grants[idx].lastUsedAt = new Date().toISOString();
    grants[idx].usageCount = (grants[idx].usageCount || 0) + 1;
  } catch {}
}

export async function listOAuthGrantsForUser(params: {
  uid: string;
  isAdmin: boolean;
}): Promise<MaskedMcpOAuthGrant[]> {
  const grants = await loadGrants(true);
  const scoped = params.isAdmin ? grants : grants.filter((g) => g.ownerUid === params.uid);
  return scoped
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
    .map(maskOAuthGrant);
}

export async function updateOAuthGrantPermissions(params: {
  grantId: string;
  actorUid: string;
  actorIsAdmin: boolean;
  permissions: McpPermission[];
}): Promise<MaskedMcpOAuthGrant | null> {
  const grants = await loadGrants(true);
  const idx = grants.findIndex((g) => g.id === params.grantId);
  if (idx === -1) return null;

  const existing = grants[idx];
  if (!params.actorIsAdmin && existing.ownerUid !== params.actorUid) {
    return null;
  }

  const allowedSet = new Set<McpPermission>(MCP_PERMISSION_IDS);
  const effectiveAdmin = existing.ownerIsAdmin;
  const filtered = Array.from(
    new Set(
      params.permissions.filter(
        (p) => allowedSet.has(p) && (effectiveAdmin || NON_ADMIN_ALLOWED_PERMISSIONS.has(p))
      )
    )
  );
  const finalPermissions: McpPermission[] = filtered.length > 0 ? filtered : ['thumbnails:read'];

  const updated: McpOAuthGrantRecord = {
    ...existing,
    permissions: finalPermissions,
    updatedAt: new Date().toISOString(),
  };

  const next = [...grants];
  next[idx] = updated;
  await saveGrants(next);
  return maskOAuthGrant(updated);
}

export async function revokeOAuthGrant(params: {
  grantId: string;
  actorUid?: string;
  actorIsAdmin?: boolean;
  bypassOwnershipCheck?: boolean;
}): Promise<boolean> {
  const grants = await loadGrants(true);
  const idx = grants.findIndex((g) => g.id === params.grantId);
  if (idx === -1) return false;

  const existing = grants[idx];
  if (
    !params.bypassOwnershipCheck &&
    !params.actorIsAdmin &&
    existing.ownerUid !== params.actorUid
  ) {
    return false;
  }

  if (existing.revokedAt) return true;
  const now = new Date().toISOString();
  const next = [...grants];
  next[idx] = { ...existing, revokedAt: now, updatedAt: now };
  await saveGrants(next);
  return true;
}

export async function revokeGrantByRefreshToken(
  refreshToken: string,
  expectedClientId?: string
): Promise<boolean> {
  if (!refreshToken || !refreshToken.startsWith('tf_ort_')) return false;
  const grants = await loadGrants(true);
  const idx = grants.findIndex((g) => safeCompareHexHash(g.refreshTokenHash, refreshToken));
  if (idx === -1) return false;
  const existing = grants[idx];
  if (expectedClientId && existing.clientId !== expectedClientId) return false;
  return revokeOAuthGrant({ grantId: existing.id, bypassOwnershipCheck: true });
}

export async function isOAuthClientEnabled(clientId: string): Promise<boolean> {
  if (clientId.startsWith('https://')) return true;
  const clients = await loadClients(false);
  const found = clients.find((c) => c.clientId === clientId);
  if (!found) return false;
  return found.enabled !== false;
}
