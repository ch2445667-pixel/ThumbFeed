import { NextRequest } from 'next/server';
import {
  resolveOAuthClientDetailed,
  revokeGrantByRefreshToken,
  revokeOAuthGrant,
  verifyOAuthClientAuthentication,
} from '@/lib/mcpOAuthStore';
import { resolvePublicOrigin } from '@/lib/mcpOAuthScopes';
import { verifyJwtAndExtractGrantForRevocation } from '@/lib/mcpOAuthTokens';
import {
  extractOAuthClientCredentials,
  oauthErrorResponse,
  oauthJsonResponse,
  oauthOptionsResponse,
  parseOAuthFormOrJson,
} from '@/lib/mcpOAuthHttp';
import { getClientIp, logSecurityEvent } from '@/lib/serverAuth';
import { checkRateLimit } from '@/lib/rateLimit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  try {
    const ip = getClientIp(req);
    const rl = await checkRateLimit({
      key: `oauth-revoke:${ip}`,
      limit: 60,
      windowMs: 60 * 1000,
    });
    if (!rl.allowed) {
      return oauthErrorResponse('temporarily_unavailable', 'Rate limit exceeded', 429, {
        'Retry-After': String(rl.retryAfterSeconds),
      });
    }

    const body = await parseOAuthFormOrJson(req);
    if (!body) {
      return oauthErrorResponse('invalid_request', 'Malformed revocation payload', 400);
    }

    const token = (body.token || '').trim();
    if (!token) {
      return oauthErrorResponse('invalid_request', 'token parameter is required', 400);
    }

    let authenticatedClientId: string | undefined;
    const hasAuthAttempt =
      Boolean((req.headers.get('authorization') || req.headers.get('Authorization') || '').trim()) ||
      Boolean((body.client_id || '').trim()) ||
      Boolean((body.client_assertion || '').trim());
    if (hasAuthAttempt) {
      const creds = extractOAuthClientCredentials(req, body);
      if (!creds.ok) {
        return oauthErrorResponse(creds.error, creds.description, 401);
      }
      const clientResult = await resolveOAuthClientDetailed(creds.clientId, { allowCimd: true });
      if (!clientResult.ok) {
        return oauthErrorResponse('invalid_client', clientResult.detail, 401);
      }
      const origin = resolvePublicOrigin(req);
      const authCheck = await verifyOAuthClientAuthentication({
        client: clientResult.client,
        creds,
        expectedAudiences: [`${origin}/api/oauth/revoke`, `${origin}/api/oauth/token`, origin],
      });
      if (!authCheck.ok) {
        return oauthErrorResponse('invalid_client', authCheck.description, 401);
      }
      authenticatedClientId = clientResult.client.clientId;
    }

    let revoked = false;
    if (token.startsWith('tf_ort_')) {
      revoked = await revokeGrantByRefreshToken(token, authenticatedClientId);
    } else if (token.split('.').length === 3) {
      const extracted = await verifyJwtAndExtractGrantForRevocation(token);
      if (extracted) {
        if (!authenticatedClientId || extracted.clientId === authenticatedClientId) {
          revoked = await revokeOAuthGrant({
            grantId: extracted.grantId,
            bypassOwnershipCheck: true,
          });
        }
      }
    }

    if (revoked) {
      logSecurityEvent('mcp_oauth_token_revoked', {
        clientId: authenticatedClientId || 'self',
        ip,
      });
    }

    // Per RFC 7009 §2.2, return HTTP 200 regardless of whether the token existed
    return oauthJsonResponse({ revoked: true }, 200);
  } catch (err) {
    console.error('[OAuth Revoke Error]:', err);
    return oauthErrorResponse('server_error', 'Failed to revoke token', 500);
  }
}

export async function OPTIONS() {
  return oauthOptionsResponse();
}
