import crypto from 'node:crypto';
import { sanitizeMediaKey } from './urlSafety';

export type SignedMediaScope = 'preview' | 'original';

// Process-scoped fallback secret if MCP_SIGNING_SECRET is not provided in env.
// Never hardcoded; rotated automatically per process if env var is unset.
const EPHEMERAL_FALLBACK_SECRET = crypto.randomBytes(32).toString('hex');

function getSigningSecret(): string {
  const fromEnv = (process.env.MCP_SIGNING_SECRET || '').trim();
  if (fromEnv.length >= 16) return fromEnv;
  return EPHEMERAL_FALLBACK_SECRET;
}

function buildPayload(cleanKey: string, exp: number, scope: SignedMediaScope): string {
  return `${cleanKey}:${exp}:${scope}`;
}

export function encodeMediaPathSegments(cleanKey: string): string {
  return cleanKey
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

export function createSignedMediaToken(
  r2Key: string,
  ttlSeconds = 14400,
  scope: SignedMediaScope = 'preview'
): { sig: string; exp: number; scope: SignedMediaScope } | null {
  const cleanKey = sanitizeMediaKey(r2Key);
  if (!cleanKey) return null;

  const clampedTtl = Math.min(Math.max(Math.floor(ttlSeconds), 30), 86400);
  const exp = Math.floor(Date.now() / 1000) + clampedTtl;
  const payload = buildPayload(cleanKey, exp, scope);
  const sig = crypto
    .createHmac('sha256', getSigningSecret())
    .update(payload)
    .digest('base64url');

  return { sig, exp, scope };
}

export function verifySignedMediaToken(
  r2Key: string,
  sig: string | null,
  expParam: string | null,
  scopeParam?: string | null
): { valid: boolean; scope?: SignedMediaScope } {
  if (!sig || !expParam) return { valid: false };
  const cleanKey = sanitizeMediaKey(r2Key);
  if (!cleanKey) return { valid: false };

  const exp = Number(expParam);
  if (!Number.isInteger(exp) || exp <= Math.floor(Date.now() / 1000)) {
    return { valid: false };
  }

  const normalizedScope: SignedMediaScope | null =
    scopeParam === 'preview' || scopeParam === 'original' ? scopeParam : null;
  if (!normalizedScope) {
    return { valid: false };
  }

  const expectedSig = crypto
    .createHmac('sha256', getSigningSecret())
    .update(buildPayload(cleanKey, exp, normalizedScope))
    .digest('base64url');

  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length) return { valid: false };

  if (!crypto.timingSafeEqual(sigBuf, expBuf)) {
    return { valid: false };
  }

  return { valid: true, scope: normalizedScope };
}

export function buildSignedMediaPath(
  r2Key: string,
  ttlSeconds = 1800,
  scope: SignedMediaScope = 'original'
): string | null {
  const cleanKey = sanitizeMediaKey(r2Key);
  if (!cleanKey) return null;
  const token = createSignedMediaToken(cleanKey, ttlSeconds, scope);
  if (!token) return null;
  return `/api/media/${encodeMediaPathSegments(cleanKey)}?mcp_sig=${encodeURIComponent(
    token.sig
  )}&exp=${token.exp}&q=${token.scope}`;
}

export function buildSignedMediaPreviewPath(
  r2Key: string,
  opts?: {
    ttlSeconds?: number;
    width?: 400 | 640 | 800;
    format?: 'jpeg' | 'webp' | 'png';
  }
): string | null {
  const cleanKey = sanitizeMediaKey(r2Key);
  if (!cleanKey) return null;
  const ttlSeconds = opts?.ttlSeconds ?? 14400;
  const token = createSignedMediaToken(cleanKey, ttlSeconds, 'preview');
  if (!token) return null;

  const params = new URLSearchParams();
  if (!cleanKey.startsWith('small/')) {
    params.set('w', String(opts?.width ?? 640));
  } else if (opts?.width && opts.width !== 640) {
    params.set('w', String(opts.width));
  }
  if (opts?.format) {
    params.set('fmt', opts.format);
  }
  params.set('mcp_sig', token.sig);
  params.set('exp', String(token.exp));
  params.set('q', 'preview');

  return `/api/media/${encodeMediaPathSegments(cleanKey)}?${params.toString()}`;
}
