import crypto from 'node:crypto';
import {
  calculateJwkThumbprint,
  exportJWK,
  generateKeyPair,
  importJWK,
  JWK,
  jwtVerify,
  SignJWT,
} from 'jose';
import {
  getOAuthGrantById,
  isOAuthClientEnabled,
  markOAuthGrantUsed,
} from './mcpOAuthStore';
import { getMcpSettings } from './mcpStore';
import { McpOAuthGrantRecord, McpPermission, McpServerSettings } from './mcpTypes';
import { isAdminEmail } from './serverAuth';

export const ACCESS_TOKEN_TTL_SECONDS = 3600; // 1 hour

type KeyLike = Awaited<ReturnType<typeof generateKeyPair>>['privateKey'] | Uint8Array;

interface RsaKeyState {
  privateKey: KeyLike;
  publicKey: KeyLike;
  publicJwk: JWK;
  kid: string;
}

const globalForOAuth = globalThis as unknown as {
  __thumbfeedOAuthRsaKeyPromise?: Promise<RsaKeyState>;
};

export function getOAuthSigningMode(): 'hmac-env' | 'ephemeral-rsa' {
  const secret = (process.env.MCP_SIGNING_SECRET || '').trim();
  if (secret.length >= 16) return 'hmac-env';
  return 'ephemeral-rsa';
}

function getHmacKey(): Uint8Array | null {
  const secret = (process.env.MCP_SIGNING_SECRET || '').trim();
  if (secret.length < 16) return null;
  const derived = crypto
    .createHash('sha256')
    .update(`thumbfeed-mcp-oauth-jwt-v1:${secret}`)
    .digest();
  return new Uint8Array(derived);
}

async function getOrInitRsaKeyState(): Promise<RsaKeyState> {
  if (!globalForOAuth.__thumbfeedOAuthRsaKeyPromise) {
    globalForOAuth.__thumbfeedOAuthRsaKeyPromise = (async () => {
      const envJwk = (process.env.MCP_OAUTH_PRIVATE_JWK || '').trim();
      if (envJwk) {
        try {
          const parsed = JSON.parse(envJwk) as JWK;
          const privateKey = (await importJWK(parsed, 'RS256')) as KeyLike;
          const pubCandidate: JWK = { ...parsed };
          delete pubCandidate.d;
          delete pubCandidate.p;
          delete pubCandidate.q;
          delete pubCandidate.dp;
          delete pubCandidate.dq;
          delete pubCandidate.qi;
          const kid = pubCandidate.kid || (await calculateJwkThumbprint(pubCandidate));
          const publicJwk: JWK = { ...pubCandidate, kid, use: 'sig', alg: 'RS256' };
          const publicKey = (await importJWK(publicJwk, 'RS256')) as KeyLike;
          return { privateKey, publicKey, publicJwk, kid };
        } catch (err) {
          console.warn('[OAuth] Invalid MCP_OAUTH_PRIVATE_JWK, falling back to generated RS256 keypair:', err);
        }
      }

      const { privateKey, publicKey } = await generateKeyPair('RS256', { modulusLength: 2048 });
      const exported = await exportJWK(publicKey);
      const kid = await calculateJwkThumbprint(exported);
      const publicJwk: JWK = {
        ...exported,
        kid,
        use: 'sig',
        alg: 'RS256',
      };
      return { privateKey, publicKey, publicJwk, kid };
    })();
  }
  return globalForOAuth.__thumbfeedOAuthRsaKeyPromise;
}

export async function getPublicJwks(): Promise<{ keys: JWK[] }> {
  if (getOAuthSigningMode() === 'hmac-env' && !(process.env.MCP_OAUTH_PRIVATE_JWK || '').trim()) {
    return { keys: [] };
  }
  const state = await getOrInitRsaKeyState();
  return { keys: [state.publicJwk] };
}

export async function signMcpAccessToken(params: {
  grant: McpOAuthGrantRecord;
  issuer: string;
}): Promise<{ accessToken: string; expiresIn: number }> {
  const nowSec = Math.floor(Date.now() / 1000);
  const jti = `tok_${crypto.randomUUID().replace(/-/g, '').slice(0, 18)}`;

  const payload = {
    gid: params.grant.id,
    client_id: params.grant.clientId,
    client_name: params.grant.clientName,
    scope: params.grant.scopes.join(' '),
    email: params.grant.ownerEmail,
  };

  const hmacKey = getHmacKey();
  if (hmacKey) {
    const accessToken = await new SignJWT(payload)
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setIssuer(params.issuer)
      .setSubject(params.grant.ownerUid)
      .setAudience(params.grant.resource)
      .setJti(jti)
      .setIssuedAt(nowSec)
      .setExpirationTime(nowSec + ACCESS_TOKEN_TTL_SECONDS)
      .sign(hmacKey);

    return { accessToken, expiresIn: ACCESS_TOKEN_TTL_SECONDS };
  }

  const rsa = await getOrInitRsaKeyState();
  const accessToken = await new SignJWT(payload)
    .setProtectedHeader({ alg: 'RS256', typ: 'JWT', kid: rsa.kid })
    .setIssuer(params.issuer)
    .setSubject(params.grant.ownerUid)
    .setAudience(params.grant.resource)
    .setJti(jti)
    .setIssuedAt(nowSec)
    .setExpirationTime(nowSec + ACCESS_TOKEN_TTL_SECONDS)
    .sign(rsa.privateKey);

  return { accessToken, expiresIn: ACCESS_TOKEN_TTL_SECONDS };
}

export async function verifyMcpOAuthAccessToken(params: {
  token: string;
  expectedIssuer: string;
  expectedAudience: string;
}): Promise<{
  ok: boolean;
  reason?:
    | 'server_disabled'
    | 'oauth_disabled'
    | 'invalid_token'
    | 'expired'
    | 'revoked'
    | 'client_disabled';
  grant?: McpOAuthGrantRecord;
  effectiveAdmin?: boolean;
  permissions?: McpPermission[];
  settings?: McpServerSettings;
}> {
  const settings = await getMcpSettings(false);
  if (!settings.enabled) {
    return { ok: false, reason: 'server_disabled', settings };
  }
  if (!settings.oauthEnabled) {
    return { ok: false, reason: 'oauth_disabled', settings };
  }

  const hmacKey = getHmacKey();
  const verifyKey = hmacKey ? hmacKey : (await getOrInitRsaKeyState()).publicKey;

  let payload: Record<string, unknown>;
  try {
    const verified = await jwtVerify(params.token, verifyKey, {
      issuer: params.expectedIssuer,
      audience: params.expectedAudience,
      algorithms: [hmacKey ? 'HS256' : 'RS256'],
    });
    payload = verified.payload as Record<string, unknown>;
  } catch (err: unknown) {
    const code = (err as { code?: string })?.code;
    if (code === 'ERR_JWT_EXPIRED') {
      return { ok: false, reason: 'expired', settings };
    }
    return { ok: false, reason: 'invalid_token', settings };
  }

  const grantId = typeof payload.gid === 'string' ? payload.gid : '';
  const clientId = typeof payload.client_id === 'string' ? payload.client_id : '';
  const sub = typeof payload.sub === 'string' ? payload.sub : '';
  if (!grantId || !clientId || !sub) {
    return { ok: false, reason: 'invalid_token', settings };
  }

  // Always check revocation/expiry against grant store (refreshed if grant was recently created/revoked)
  let grant = await getOAuthGrantById(grantId, false);
  if (!grant) {
    grant = await getOAuthGrantById(grantId, true);
  }
  if (!grant) {
    return { ok: false, reason: 'revoked', settings };
  }

  // Re-check R2-synced revocation periodically/fresh when cached grant still looks active
  if (grant.revokedAt || Date.parse(grant.refreshExpiresAt) <= Date.now()) {
    return { ok: false, reason: 'revoked', settings };
  }
  if (grant.ownerUid !== sub || grant.clientId !== clientId) {
    return { ok: false, reason: 'invalid_token', settings };
  }

  const clientEnabled = await isOAuthClientEnabled(clientId);
  if (!clientEnabled) {
    return { ok: false, reason: 'client_disabled', settings };
  }

  void markOAuthGrantUsed(grant.id);

  const effectiveAdmin = isAdminEmail(grant.ownerEmail);
  return {
    ok: true,
    grant,
    effectiveAdmin,
    permissions: grant.permissions,
    settings,
  };
}

export async function verifyJwtAndExtractGrantForRevocation(
  rawToken: string
): Promise<{ grantId: string; clientId: string } | null> {
  if (!rawToken || rawToken.split('.').length !== 3) return null;
  try {
    const hmacKey = getHmacKey();
    const verifyKey = hmacKey ? hmacKey : (await getOrInitRsaKeyState()).publicKey;
    // Allow revoking even recently-expired tokens only if the cryptographic signature is valid
    const verified = await jwtVerify(rawToken, verifyKey, {
      clockTolerance: 365 * 24 * 60 * 60,
      algorithms: [hmacKey ? 'HS256' : 'RS256'],
    });
    const gid = typeof verified.payload.gid === 'string' ? verified.payload.gid : '';
    const clientId =
      typeof verified.payload.client_id === 'string' ? verified.payload.client_id : '';
    if (gid && clientId) {
      return { grantId: gid, clientId };
    }
  } catch {
    return null;
  }
  return null;
}
