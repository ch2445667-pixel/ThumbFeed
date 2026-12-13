import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getMcpSettings, updateMcpSettings } from '@/lib/mcpStore';
import { resolvePublicOrigin } from '@/lib/mcpOAuthScopes';
import { getOAuthSigningMode } from '@/lib/mcpOAuthTokens';
import { MCP_PERMISSION_DEFINITIONS } from '@/lib/mcpTypes';
import { MCP_TOOL_CATALOG } from '@/lib/mcpServer';
import { isR2Configured } from '@/lib/r2';
import {
  getClientIp,
  isAdminEmail,
  logSecurityEvent,
  requireAdmin,
  requireUser,
  safeErrorResponse,
  verifyCsrfAndJson,
} from '@/lib/serverAuth';
import { checkRateLimit, rateLimitResponse } from '@/lib/rateLimit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const SHARED_APP_ORIGIN = 'https://ais-pre-6c7pcn24erkqeymq42knl2-860898429287.asia-northeast1.run.app';
const DEV_APP_ORIGIN = 'https://ais-dev-6c7pcn24erkqeymq42knl2-860898429287.asia-northeast1.run.app';

const patchSettingsSchema = z.object({
  enabled: z.boolean().optional(),
  allowPublicReadOnly: z.boolean().optional(),
  defaultRateLimitPerMin: z.number().int().min(10).max(600).optional(),
  allowOriginalImageUrls: z.boolean().optional(),
  oauthEnabled: z.boolean().optional(),
  oauthAllowDynamicRegistration: z.boolean().optional(),
  oauthAllowCimd: z.boolean().optional(),
});

export async function GET(req: NextRequest) {
  try {
    const authResult = await requireUser(req);
    if ('errorResponse' in authResult) return authResult.errorResponse;

    const rl = await checkRateLimit({
      key: `mcp-settings-get:${authResult.user.uid}`,
      limit: 120,
      windowMs: 60 * 1000,
    });
    if (!rl.allowed) return rateLimitResponse(rl.retryAfterSeconds);

    const settings = await getMcpSettings(true);
    const currentOrigin = resolvePublicOrigin(req);
    const isAdmin = isAdminEmail(authResult.user.email);
    const isDevPreviewHost = currentOrigin.includes('ais-dev-');
    const externalOrigin = isDevPreviewHost ? SHARED_APP_ORIGIN : currentOrigin;

    return NextResponse.json({
      settings,
      isAdmin,
      health: {
        status: settings.enabled ? 'available' : 'disabled',
        transport: 'streamable-http',
        protocol: 'MCP 2025-03-26 / OAuth 2.1 + PKCE',
        storageConnected: isR2Configured(),
        toolCount: MCP_TOOL_CATALOG.length,
        isDevPreviewHost,
        oauthStatus: settings.enabled && settings.oauthEnabled ? 'enabled' : 'disabled',
        signingMode: getOAuthSigningMode(),
      },
      endpoints: {
        currentOrigin,
        currentMcpUrl: `${currentOrigin}/api/mcp`,
        sharedAppMcpUrl: `${SHARED_APP_ORIGIN}/api/mcp`,
        devPreviewMcpUrl: `${DEV_APP_ORIGIN}/api/mcp`,
        recommendedExternalUrl: `${externalOrigin}/api/mcp`,
        oauthProtectedResourceUrl: `${externalOrigin}/.well-known/oauth-protected-resource/api/mcp`,
        oauthAuthorizationServerUrl: `${externalOrigin}/.well-known/oauth-authorization-server`,
        oauthAuthorizeUrl: `${externalOrigin}/oauth/authorize`,
        oauthTokenUrl: `${externalOrigin}/api/oauth/token`,
        oauthRegisterUrl: `${externalOrigin}/api/oauth/register`,
        oauthRevokeUrl: `${externalOrigin}/api/oauth/revoke`,
        oauthJwksUrl: `${externalOrigin}/.well-known/jwks.json`,
      },
      permissions: MCP_PERMISSION_DEFINITIONS,
      tools: MCP_TOOL_CATALOG,
    });
  } catch (err) {
    return safeErrorResponse(err, 'Failed to load MCP settings');
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const csrfError = verifyCsrfAndJson(req);
    if (csrfError) return csrfError;

    const authResult = await requireAdmin(req);
    if ('errorResponse' in authResult) return authResult.errorResponse;

    const ip = getClientIp(req);
    const rl = await checkRateLimit({
      key: `mcp-settings-patch:${authResult.user.uid}`,
      limit: 30,
      windowMs: 60 * 1000,
    });
    if (!rl.allowed) return rateLimitResponse(rl.retryAfterSeconds);

    const body = await req.json().catch(() => null);
    const parsed = patchSettingsSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid MCP settings payload' }, { status: 400 });
    }

    const updated = await updateMcpSettings(parsed.data, authResult.user.email);
    logSecurityEvent('mcp_settings_updated', {
      uid: authResult.user.uid,
      enabled: updated.enabled,
      oauthEnabled: updated.oauthEnabled,
      ip,
    });

    return NextResponse.json({ success: true, settings: updated });
  } catch (err) {
    return safeErrorResponse(err, 'Failed to update MCP settings');
  }
}
