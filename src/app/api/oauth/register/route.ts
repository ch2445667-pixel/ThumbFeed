import { NextRequest } from 'next/server';
import { z } from 'zod';
import { getMcpSettings } from '@/lib/mcpStore';
import {
  createDynamicOAuthClient,
  validateOAuthRedirectUri,
} from '@/lib/mcpOAuthStore';
import {
  oauthErrorResponse,
  oauthJsonResponse,
  oauthOptionsResponse,
} from '@/lib/mcpOAuthHttp';
import { getClientIp, logSecurityEvent } from '@/lib/serverAuth';
import { checkRateLimit } from '@/lib/rateLimit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const registerSchema = z.object({
  client_name: z.string().trim().max(200).optional(),
  redirect_uris: z.array(z.string().trim().min(1).max(2048)).min(1).max(25),
  token_endpoint_auth_method: z
    .enum(['none', 'client_secret_post', 'client_secret_basic'])
    .optional(),
  grant_types: z.array(z.string().trim()).max(15).optional(),
  response_types: z.array(z.string().trim()).max(15).optional(),
  scope: z.string().trim().max(2000).optional(),
  client_uri: z.string().trim().max(1024).optional(),
  logo_uri: z.string().trim().max(1024).optional(),
  software_id: z.string().trim().max(80).optional(),
  software_version: z.string().trim().max(40).optional(),
});

export async function POST(req: NextRequest) {
  try {
    const ip = getClientIp(req);
    const rl = await checkRateLimit({
      key: `oauth-dcr:${ip}`,
      limit: 30,
      windowMs: 15 * 60 * 1000,
    });
    if (!rl.allowed) {
      return oauthErrorResponse(
        'temporarily_unavailable',
        'Dynamic client registration rate limit exceeded.',
        429,
        { 'Retry-After': String(rl.retryAfterSeconds) }
      );
    }

    const settings = await getMcpSettings(false);
    if (!settings.enabled || !settings.oauthEnabled) {
      return oauthErrorResponse(
        'server_error',
        'OAuth authentication is disabled on this ThumbFeed MCP server.',
        403
      );
    }
    if (!settings.oauthAllowDynamicRegistration) {
      return oauthErrorResponse(
        'invalid_client_metadata',
        'Dynamic Client Registration is disabled. Register an OAuth client manually in ThumbFeed Settings.',
        403
      );
    }

    const body = await req.json().catch(() => null);
    const parsed = registerSchema.safeParse(body);
    if (!parsed.success) {
      return oauthErrorResponse(
        'invalid_client_metadata',
        parsed.error.issues[0]?.message || 'Invalid client registration metadata',
        400
      );
    }

    const data = parsed.data;
    const validRedirectUris: string[] = [];
    for (const uri of data.redirect_uris) {
      const checked = validateOAuthRedirectUri(uri);
      if (!checked) {
        return oauthErrorResponse(
          'invalid_redirect_uri',
          'Redirect URIs must use https:// (or loopback http://localhost / 127.0.0.1) without wildcards or fragments.',
          400
        );
      }
      validRedirectUris.push(checked);
    }

    if (data.grant_types && !data.grant_types.includes('authorization_code')) {
      return oauthErrorResponse(
        'invalid_client_metadata',
        'grant_types must include authorization_code.',
        400
      );
    }
    if (data.response_types && !data.response_types.includes('code')) {
      return oauthErrorResponse(
        'invalid_client_metadata',
        'response_types must include code.',
        400
      );
    }

    const { record, plainClientSecret } = await createDynamicOAuthClient({
      clientName: data.client_name || 'AI Connector Client',
      redirectUris: validRedirectUris,
      tokenEndpointAuthMethod: data.token_endpoint_auth_method,
      clientUri: data.client_uri,
      logoUri: data.logo_uri,
      softwareId: data.software_id,
      softwareVersion: data.software_version,
    });

    logSecurityEvent('mcp_oauth_dcr_registered', {
      clientId: record.clientId,
      clientName: record.clientName,
      authMethod: record.tokenEndpointAuthMethod,
      ip,
    });

    const issuedAtSec = Math.floor(Date.parse(record.createdAt) / 1000);
    return oauthJsonResponse(
      {
        client_id: record.clientId,
        client_id_issued_at: issuedAtSec,
        ...(plainClientSecret
          ? {
              client_secret: plainClientSecret,
              client_secret_expires_at: 0,
            }
          : {}),
        client_name: record.clientName,
        redirect_uris: record.redirectUris,
        token_endpoint_auth_method: record.tokenEndpointAuthMethod,
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        scope: data.scope || 'mcp:tools mcp:read offline_access',
        ...(record.clientUri ? { client_uri: record.clientUri } : {}),
        ...(record.logoUri ? { logo_uri: record.logoUri } : {}),
      },
      201
    );
  } catch (err) {
    console.error('[OAuth DCR Error]:', err);
    return oauthErrorResponse(
      'server_error',
      err instanceof Error ? err.message : 'Dynamic client registration failed',
      500
    );
  }
}

export async function OPTIONS() {
  return oauthOptionsResponse();
}
