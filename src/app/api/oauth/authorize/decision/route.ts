import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getMcpSettings } from '@/lib/mcpStore';
import {
  issueAuthorizationCode,
  matchOAuthRedirectUri,
  resolveOAuthClientDetailed,
} from '@/lib/mcpOAuthStore';
import {
  normalizeAndValidateResource,
  parseScopeString,
  resolveOAuthPermissionsFromScopes,
  resolvePublicOrigin,
} from '@/lib/mcpOAuthScopes';
import {
  MCP_PERMISSION_IDS,
  McpPermission,
  NON_ADMIN_ALLOWED_PERMISSIONS,
} from '@/lib/mcpTypes';
import {
  getClientIp,
  isAdminEmail,
  logSecurityEvent,
  requireUser,
  safeErrorResponse,
  verifyCsrfAndJson,
} from '@/lib/serverAuth';
import { checkRateLimit, rateLimitResponse } from '@/lib/rateLimit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Limits are generous because AI connectors such as Gemini send an opaque
// state blob (often a base64 JSON payload) that easily passes 1024 characters.
// A short limit rejected valid Google consent flows with
// "Too big: expected string to have <=1024 characters".
const decisionSchema = z.object({
  decision: z.enum(['approve', 'deny']),
  client_id: z.string().trim().min(1).max(2048),
  redirect_uri: z.string().trim().min(1).max(4096),
  response_type: z.literal('code'),
  code_challenge: z.string().trim().regex(/^[A-Za-z0-9_-]{43,128}$/),
  code_challenge_method: z.literal('S256'),
  state: z.string().max(8192).optional(),
  scope: z.string().max(4000).optional(),
  resource: z.string().max(2048).optional(),
  permissions: z.array(z.enum(MCP_PERMISSION_IDS)).optional(),
});

export async function POST(req: NextRequest) {
  try {
    const csrfError = verifyCsrfAndJson(req);
    if (csrfError) return csrfError;

    const authResult = await requireUser(req);
    if ('errorResponse' in authResult) return authResult.errorResponse;

    const rl = await checkRateLimit({
      key: `oauth-decision:${authResult.user.uid}`,
      limit: 40,
      windowMs: 5 * 60 * 1000,
    });
    if (!rl.allowed) return rateLimitResponse(rl.retryAfterSeconds);

    const settings = await getMcpSettings(false);
    if (!settings.enabled || !settings.oauthEnabled) {
      return NextResponse.json(
        { error: 'OAuth authentication is disabled in ThumbFeed Settings.' },
        { status: 403 }
      );
    }

    const body = await req.json().catch(() => null);
    const parsed = decisionSchema.safeParse(body);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const field = issue?.path?.length ? `${issue.path.join('.')}: ` : '';
      logSecurityEvent('mcp_oauth_decision_invalid', {
        uid: authResult.user.uid,
        field: issue?.path?.join('.') || 'unknown',
        ip: getClientIp(req),
      });
      return NextResponse.json(
        {
          error: `Invalid authorization request: ${field}${
            issue?.message || 'the payload is not valid.'
          }`,
        },
        { status: 400 }
      );
    }

    const data = parsed.data;
    const clientResult = await resolveOAuthClientDetailed(data.client_id, {
      allowCimd: settings.oauthAllowCimd,
    });
    if (!clientResult.ok) {
      return NextResponse.json({ error: clientResult.detail }, { status: 400 });
    }
    const client = clientResult.client;
    if (!client.enabled) {
      return NextResponse.json(
        { error: 'OAuth client has been disabled.' },
        { status: 400 }
      );
    }

    const matchedRedirect = matchOAuthRedirectUri(data.redirect_uri, client.redirectUris);
    if (!matchedRedirect) {
      return NextResponse.json(
        { error: 'redirect_uri is not authorized for this OAuth client.' },
        { status: 400 }
      );
    }

    const origin = resolvePublicOrigin(req);
    const redirectUrl = new URL(matchedRedirect);

    if (data.decision === 'deny') {
      redirectUrl.searchParams.set('error', 'access_denied');
      redirectUrl.searchParams.set(
        'error_description',
        'The ThumbFeed user denied the authorization request.'
      );
      if (data.state) redirectUrl.searchParams.set('state', data.state);
      redirectUrl.searchParams.set('iss', origin);

      logSecurityEvent('mcp_oauth_consent_denied', {
        uid: authResult.user.uid,
        clientId: client.clientId,
        ip: getClientIp(req),
      });

      return NextResponse.json({ redirectTo: redirectUrl.toString() });
    }

    const resourceCheck = normalizeAndValidateResource(data.resource, origin);
    if (!resourceCheck.ok) {
      redirectUrl.searchParams.set('error', 'invalid_target');
      redirectUrl.searchParams.set('error_description', resourceCheck.error);
      if (data.state) redirectUrl.searchParams.set('state', data.state);
      redirectUrl.searchParams.set('iss', origin);
      return NextResponse.json({ redirectTo: redirectUrl.toString() });
    }

    const ownerIsAdmin = isAdminEmail(authResult.user.email);
    const requestedScopes = parseScopeString(data.scope);
    const scopeResolved = resolveOAuthPermissionsFromScopes({
      scopes: requestedScopes,
      ownerIsAdmin,
      clientAllowedPermissions: client.allowedPermissions,
    });

    let finalPermissions: McpPermission[] = scopeResolved.permissions;
    if (Array.isArray(data.permissions) && data.permissions.length > 0) {
      const clientCap = client.allowedPermissions ? new Set(client.allowedPermissions) : null;
      const filtered = data.permissions.filter((p) => {
        if (!ownerIsAdmin && !NON_ADMIN_ALLOWED_PERMISSIONS.has(p)) return false;
        if (clientCap && !clientCap.has(p)) return false;
        return true;
      });
      if (filtered.length === 0) {
        return NextResponse.json(
          { error: 'Select at least one permitted permission before approving access.' },
          { status: 400 }
        );
      }
      finalPermissions = Array.from(new Set(filtered));
    }

    const finalScopes = Array.from(
      new Set([
        ...requestedScopes.filter((s) => s === 'offline_access' || s === 'mcp:tools' || s === 'mcp:read' || s === 'mcp:write'),
        ...finalPermissions,
      ])
    );

    const code = await issueAuthorizationCode({
      clientId: client.clientId,
      clientName: client.clientName,
      registrationType: client.registrationType,
      redirectUri: matchedRedirect,
      codeChallenge: data.code_challenge,
      resource: resourceCheck.resource,
      scopes: finalScopes,
      permissions: finalPermissions,
      ownerUid: authResult.user.uid,
      ownerEmail: authResult.user.email,
      ownerIsAdmin,
    });

    redirectUrl.searchParams.set('code', code);
    if (data.state) redirectUrl.searchParams.set('state', data.state);
    redirectUrl.searchParams.set('iss', origin);

    logSecurityEvent('mcp_oauth_consent_approved', {
      uid: authResult.user.uid,
      clientId: client.clientId,
      registrationType: client.registrationType,
      permissionCount: finalPermissions.length,
      ip: getClientIp(req),
    });

    return NextResponse.json({ redirectTo: redirectUrl.toString() });
  } catch (err) {
    return safeErrorResponse(err, 'Failed to process OAuth authorization decision');
  }
}
