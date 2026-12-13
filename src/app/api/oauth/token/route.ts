import { NextRequest } from 'next/server';
import { getMcpSettings } from '@/lib/mcpStore';
import {
  consumeAuthorizationCode,
  createOAuthGrant,
  resolveOAuthClientDetailed,
  rotateOAuthRefreshToken,
  verifyOAuthClientAuthentication,
  verifyPkceS256,
} from '@/lib/mcpOAuthStore';
import {
  normalizeAndValidateResource,
  resolvePublicOrigin,
} from '@/lib/mcpOAuthScopes';
import { signMcpAccessToken } from '@/lib/mcpOAuthTokens';
import {
  extractOAuthClientCredentials,
  oauthErrorResponse,
  oauthJsonResponse,
  oauthOptionsResponse,
  parseOAuthFormOrJson,
} from '@/lib/mcpOAuthHttp';
import { getClientIp, isAdminEmail, logSecurityEvent } from '@/lib/serverAuth';
import { checkRateLimit } from '@/lib/rateLimit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  try {
    const ip = getClientIp(req);
    const rl = await checkRateLimit({
      key: `oauth-token:${ip}`,
      limit: 60,
      windowMs: 60 * 1000,
    });
    if (!rl.allowed) {
      return oauthErrorResponse('temporarily_unavailable', 'Rate limit exceeded', 429, {
        'Retry-After': String(rl.retryAfterSeconds),
      });
    }

    const settings = await getMcpSettings(false);
    if (!settings.enabled || !settings.oauthEnabled) {
      return oauthErrorResponse(
        'server_error',
        'OAuth authentication is currently disabled on this server.',
        403
      );
    }

    const body = await parseOAuthFormOrJson(req);
    if (!body) {
      return oauthErrorResponse('invalid_request', 'Malformed token request payload', 400);
    }

    const creds = extractOAuthClientCredentials(req, body);
    if (!creds.ok) {
      return oauthErrorResponse(creds.error, creds.description, 401);
    }

    const clientResult = await resolveOAuthClientDetailed(creds.clientId, {
      allowCimd: settings.oauthAllowCimd,
    });
    if (!clientResult.ok) {
      return oauthErrorResponse('invalid_client', clientResult.detail, 401);
    }
    const client = clientResult.client;
    if (!client.enabled) {
      return oauthErrorResponse('invalid_client', 'OAuth client has been disabled', 401);
    }

    const origin = resolvePublicOrigin(req);
    const authCheck = await verifyOAuthClientAuthentication({
      client,
      creds,
      expectedAudiences: [`${origin}/api/oauth/token`, origin],
    });
    if (!authCheck.ok) {
      logSecurityEvent('mcp_oauth_client_auth_failed', {
        clientId: client.clientId,
        method: creds.authMethodUsed,
        ip,
      });
      return oauthErrorResponse('invalid_client', authCheck.description, 401);
    }

    const grantType = (body.grant_type || '').trim();

    if (grantType === 'authorization_code') {
      const code = (body.code || '').trim();
      const redirectUri = (body.redirect_uri || '').trim();
      const codeVerifier = (body.code_verifier || '').trim();
      const requestedResource = body.resource;

      if (!code || !redirectUri || !codeVerifier) {
        return oauthErrorResponse(
          'invalid_request',
          'code, redirect_uri, and code_verifier are required for authorization_code grants.',
          400
        );
      }

      const codeRecord = await consumeAuthorizationCode(code);
      if (!codeRecord) {
        return oauthErrorResponse(
          'invalid_grant',
          'Authorization code is invalid, expired, or already used.',
          400
        );
      }

      if (codeRecord.clientId !== client.clientId || codeRecord.redirectUri !== redirectUri) {
        return oauthErrorResponse(
          'invalid_grant',
          'Authorization code does not match client_id or redirect_uri.',
          400
        );
      }

      if (!verifyPkceS256(codeVerifier, codeRecord.codeChallenge)) {
        logSecurityEvent('mcp_oauth_pkce_failed', {
          clientId: client.clientId,
          ip,
        });
        return oauthErrorResponse('invalid_grant', 'Invalid PKCE code_verifier.', 400);
      }

      if (requestedResource && requestedResource.trim()) {
        const resCheck = normalizeAndValidateResource(requestedResource, origin);
        if (!resCheck.ok || resCheck.resource !== codeRecord.resource) {
          return oauthErrorResponse(
            'invalid_target',
            'Requested resource does not match the authorized MCP resource.',
            400
          );
        }
      }

      const ownerIsAdmin = isAdminEmail(codeRecord.ownerEmail);
      const { grant, refreshToken } = await createOAuthGrant({
        clientId: client.clientId,
        clientName: client.clientName,
        registrationType: client.registrationType,
        clientUri: client.clientUri,
        ownerUid: codeRecord.ownerUid,
        ownerEmail: codeRecord.ownerEmail,
        ownerIsAdmin,
        resource: codeRecord.resource,
        scopes: codeRecord.scopes,
        permissions: codeRecord.permissions,
      });

      const { accessToken, expiresIn } = await signMcpAccessToken({
        grant,
        issuer: origin,
      });

      logSecurityEvent('mcp_oauth_token_issued', {
        grantId: grant.id,
        clientId: client.clientId,
        grantType: 'authorization_code',
        ip,
      });

      return oauthJsonResponse({
        access_token: accessToken,
        token_type: 'Bearer',
        expires_in: expiresIn,
        refresh_token: refreshToken,
        scope: grant.scopes.join(' '),
      });
    }

    if (grantType === 'refresh_token') {
      const rawRefreshToken = (body.refresh_token || '').trim();
      if (!rawRefreshToken) {
        return oauthErrorResponse('invalid_request', 'refresh_token is required.', 400);
      }

      const rotated = await rotateOAuthRefreshToken({
        refreshToken: rawRefreshToken,
        clientId: client.clientId,
      });
      if (!rotated) {
        return oauthErrorResponse(
          'invalid_grant',
          'Refresh token is invalid, expired, or revoked.',
          400
        );
      }

      if (body.resource && body.resource.trim()) {
        const resCheck = normalizeAndValidateResource(body.resource, origin);
        if (!resCheck.ok || resCheck.resource !== rotated.grant.resource) {
          return oauthErrorResponse(
            'invalid_target',
            'Requested resource does not match grant audience.',
            400
          );
        }
      }

      const { accessToken, expiresIn } = await signMcpAccessToken({
        grant: rotated.grant,
        issuer: origin,
      });

      logSecurityEvent('mcp_oauth_token_refreshed', {
        grantId: rotated.grant.id,
        clientId: client.clientId,
        ip,
      });

      return oauthJsonResponse({
        access_token: accessToken,
        token_type: 'Bearer',
        expires_in: expiresIn,
        refresh_token: rotated.newRefreshToken,
        scope: rotated.grant.scopes.join(' '),
      });
    }

    return oauthErrorResponse(
      'unsupported_grant_type',
      'Supported grant_type values are authorization_code and refresh_token.',
      400
    );
  } catch (err) {
    console.error('[OAuth Token Error]:', err);
    return oauthErrorResponse('server_error', 'Failed to process OAuth token request.', 500);
  }
}

export async function OPTIONS() {
  return oauthOptionsResponse();
}
