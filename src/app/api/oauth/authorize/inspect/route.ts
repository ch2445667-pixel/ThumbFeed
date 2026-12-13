import { NextRequest, NextResponse } from 'next/server';
import { getMcpSettings } from '@/lib/mcpStore';
import {
  matchOAuthRedirectUri,
  resolveOAuthClientDetailed,
} from '@/lib/mcpOAuthStore';
import {
  normalizeAndValidateResource,
  parseScopeString,
  resolveOAuthPermissionsFromScopes,
  resolvePublicOrigin,
} from '@/lib/mcpOAuthScopes';
import { MCP_PERMISSION_DEFINITIONS } from '@/lib/mcpTypes';
import { getClientIp, logSecurityEvent } from '@/lib/serverAuth';
import { checkRateLimit, rateLimitResponse } from '@/lib/rateLimit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    const ip = getClientIp(req);
    const rl = await checkRateLimit({
      key: `oauth-inspect:${ip}`,
      limit: 120,
      windowMs: 60 * 1000,
    });
    if (!rl.allowed) return rateLimitResponse(rl.retryAfterSeconds);

    const settings = await getMcpSettings(false);
    if (!settings.enabled || !settings.oauthEnabled) {
      return NextResponse.json(
        {
          valid: false,
          canRedirectError: false,
          error: 'server_disabled',
          errorDescription: 'OAuth authentication is currently disabled in ThumbFeed Settings.',
        },
        { status: 403, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    const sp = req.nextUrl.searchParams;
    const responseType = (sp.get('response_type') || '').trim();
    const clientId = (sp.get('client_id') || '').trim();
    const redirectUriRaw = (sp.get('redirect_uri') || '').trim();
    const codeChallenge = (sp.get('code_challenge') || '').trim();
    const codeChallengeMethod = (sp.get('code_challenge_method') || '').trim();
    const state = sp.get('state') || undefined;
    const scopeRaw = sp.get('scope') || '';
    const resourceRaw = sp.get('resource') || '';

    if (!clientId) {
      return NextResponse.json(
        {
          valid: false,
          canRedirectError: false,
          error: 'invalid_request',
          errorDescription: 'Missing client_id parameter.',
        },
        { status: 400, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    const clientResult = await resolveOAuthClientDetailed(clientId, {
      allowCimd: settings.oauthAllowCimd,
    });
    if (!clientResult.ok) {
      logSecurityEvent('mcp_oauth_client_resolve_failed', {
        reason: clientResult.reason,
        clientId: clientId.slice(0, 120),
        ip,
      });
      return NextResponse.json(
        {
          valid: false,
          canRedirectError: false,
          error: 'invalid_client',
          errorDescription: clientResult.detail,
        },
        { status: 400, headers: { 'Cache-Control': 'no-store' } }
      );
    }
    const client = clientResult.client;

    if (!client.enabled) {
      return NextResponse.json(
        {
          valid: false,
          canRedirectError: false,
          error: 'unauthorized_client',
          errorDescription: 'This OAuth client has been disabled by a ThumbFeed administrator.',
        },
        { status: 403, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    const matchedRedirect = matchOAuthRedirectUri(redirectUriRaw, client.redirectUris);
    if (!matchedRedirect) {
      return NextResponse.json(
        {
          valid: false,
          canRedirectError: false,
          error: 'invalid_redirect_uri',
          errorDescription:
            'The supplied redirect_uri does not exactly match any authorized callback URL for this client.',
        },
        { status: 400, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    const origin = resolvePublicOrigin(req);

    // From this point forward, client_id + redirect_uri are verified, so protocol errors may offer a safe redirect URL
    const buildErrorRedirect = (errCode: string, desc: string) => {
      const target = new URL(matchedRedirect);
      target.searchParams.set('error', errCode);
      target.searchParams.set('error_description', desc);
      if (state) target.searchParams.set('state', state);
      target.searchParams.set('iss', origin);
      return target.toString();
    };

    if (responseType !== 'code') {
      const desc = 'Only response_type=code is supported (OAuth 2.1).';
      return NextResponse.json(
        {
          valid: false,
          canRedirectError: true,
          errorRedirectUrl: buildErrorRedirect('unsupported_response_type', desc),
          error: 'unsupported_response_type',
          errorDescription: desc,
        },
        { status: 400, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    if (codeChallengeMethod !== 'S256' || !/^[A-Za-z0-9_-]{43,128}$/.test(codeChallenge)) {
      const desc = 'PKCE with code_challenge_method=S256 and a valid code_challenge is required.';
      return NextResponse.json(
        {
          valid: false,
          canRedirectError: true,
          errorRedirectUrl: buildErrorRedirect('invalid_request', desc),
          error: 'invalid_request',
          errorDescription: desc,
        },
        { status: 400, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    const resourceResult = normalizeAndValidateResource(resourceRaw, origin);
    if (!resourceResult.ok) {
      return NextResponse.json(
        {
          valid: false,
          canRedirectError: true,
          errorRedirectUrl: buildErrorRedirect('invalid_target', resourceResult.error),
          error: 'invalid_target',
          errorDescription: resourceResult.error,
        },
        { status: 400, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    const scopes = parseScopeString(scopeRaw);
    const adminScopeResolution = resolveOAuthPermissionsFromScopes({
      scopes,
      ownerIsAdmin: true,
      clientAllowedPermissions: client.allowedPermissions,
    });
    const memberScopeResolution = resolveOAuthPermissionsFromScopes({
      scopes,
      ownerIsAdmin: false,
      clientAllowedPermissions: client.allowedPermissions,
    });

    let redirectHost = '';
    try {
      redirectHost = new URL(matchedRedirect).host;
    } catch {}

    return NextResponse.json(
      {
        valid: true,
        issuer: origin,
        client: {
          clientId: client.clientId,
          clientName: client.clientName,
          registrationType: client.registrationType,
          clientUri: client.clientUri,
          logoUri: client.logoUri,
        },
        redirectUri: matchedRedirect,
        redirectHost,
        resource: resourceResult.resource,
        scopes,
        adminPermissions: adminScopeResolution.permissions,
        memberPermissions: memberScopeResolution.permissions,
        permissionDefinitions: MCP_PERMISSION_DEFINITIONS,
      },
      { status: 200, headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    console.error('[OAuth Authorize Inspect Error]:', err);
    return NextResponse.json(
      {
        valid: false,
        canRedirectError: false,
        error: 'server_error',
        errorDescription: 'Failed to inspect authorization request.',
      },
      { status: 500, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
