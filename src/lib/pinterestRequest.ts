import { NextRequest, NextResponse } from 'next/server';
import { isAdminEmail, VerifiedUser } from './serverAuth';
import {
  getPinterestAppCredentials,
  getPinterestUserRecord,
  getTodayDayKey,
} from './pinterestStore';
import { PinterestPublicConfigResponse } from './pinterestTypes';
import { PinterestApiError } from './pinterestClient';

export const KNOWN_APP_ORIGINS = {
  development: 'https://ais-dev-6c7pcn24erkqeymq42knl2-860898429287.asia-northeast1.run.app',
  shared: 'https://ais-pre-6c7pcn24erkqeymq42knl2-860898429287.asia-northeast1.run.app',
  customDomain: 'https://thumbfeed.ai.studio',
} as const;

export function getRequestOrigin(req: NextRequest | Request): string {
  const host = (req.headers.get('x-forwarded-host') || req.headers.get('host') || 'localhost:3000')
    .split(',')[0]
    .trim();
  const rawProto = (req.headers.get('x-forwarded-proto') || '').split(',')[0].trim().toLowerCase();
  const isLocal = /^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(host);
  const proto = rawProto === 'http' || rawProto === 'https' ? rawProto : isLocal ? 'http' : 'https';
  return `${proto}://${host}`;
}

export function buildKnownRedirectUris(req: NextRequest | Request) {
  const currentOrigin = getRequestOrigin(req);
  return {
    current: `${currentOrigin}/api/pinterest/oauth/callback`,
    development: `${KNOWN_APP_ORIGINS.development}/api/pinterest/oauth/callback`,
    shared: `${KNOWN_APP_ORIGINS.shared}/api/pinterest/oauth/callback`,
    customDomain: `${KNOWN_APP_ORIGINS.customDomain}/api/pinterest/oauth/callback`,
  };
}

function maskAppId(appId: string): string {
  if (!appId) return '';
  if (appId.length <= 6) return '••••••';
  return `${appId.slice(0, 4)}••••${appId.slice(-4)}`;
}

export async function buildPublicPinterestConfig(
  req: NextRequest | Request,
  user: VerifiedUser
): Promise<PinterestPublicConfigResponse> {
  const creds = await getPinterestAppCredentials();
  const record = await getPinterestUserRecord(user.uid);
  const knownRedirectUris = buildKnownRedirectUris(req);
  const activeRedirectUri = creds.redirectUriOverride || knownRedirectUris.current;
  const admin = isAdminEmail(user.email);

  const token = record.token;
  const connected = Boolean(token?.accessToken);
  const refreshExpired =
    token?.refreshTokenExpiresAt &&
    Number.isFinite(Date.parse(token.refreshTokenExpiresAt)) &&
    Date.parse(token.refreshTokenExpiresAt) <= Date.now();
  const accessExpired =
    token?.expiresAt &&
    Number.isFinite(Date.parse(token.expiresAt)) &&
    Date.parse(token.expiresAt) <= Date.now();

  const connectionValid = connected && !(accessExpired && (!token?.refreshToken || refreshExpired));

  const today = getTodayDayKey();
  const estimatedRequestsToday =
    record.preferences.requestsDayKey === today ? record.preferences.estimatedRequestsToday : 0;

  return {
    configured: Boolean(creds.appId && creds.appSecret),
    credentialSource: creds.source,
    ...(admin && creds.appId ? { maskedAppId: maskAppId(creds.appId) } : {}),
    ...(admin && creds.redirectUriOverride ? { redirectUriOverride: creds.redirectUriOverride } : {}),
    activeRedirectUri,
    knownRedirectUris,
    connected,
    connectionValid,
    account: token
      ? {
          username: token.accountUsername,
          name: token.accountName,
          profileImage: token.accountProfileImage,
          accountType: token.accountType,
          apiEnvironment: token.apiEnvironment || 'production',
          authMethod: token.authMethod || 'oauth',
          scope: token.scope,
          connectedAt: token.connectedAt,
          expiresAt: token.expiresAt,
        }
      : null,
    preferences: {
      ...record.preferences,
      estimatedRequestsToday,
      requestsDayKey: today,
    },
    rateLimit: {
      estimatedRequestsToday,
      requestsDayKey: today,
      lastHeaders: record.preferences.lastRateLimit ?? null,
    },
    isAdmin: admin,
  };
}

export function pinterestErrorToResponse(err: unknown): NextResponse {
  if (err instanceof PinterestApiError) {
    return NextResponse.json(
      {
        error: err.message,
        code: err.code,
        ...(err.retryAfterSeconds ? { retryAfterSeconds: err.retryAfterSeconds } : {}),
      },
      { status: err.status }
    );
  }
  const message = err instanceof Error ? err.message : 'Unexpected Pinterest integration error';
  return NextResponse.json({ error: message, code: 'unknown_error' }, { status: 500 });
}
