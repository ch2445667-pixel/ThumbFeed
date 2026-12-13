import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import {
  createManualOAuthClient,
  listOAuthClientsForUser,
  validateOAuthRedirectUri,
} from '@/lib/mcpOAuthStore';
import { MCP_PERMISSION_IDS } from '@/lib/mcpTypes';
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

const createClientSchema = z.object({
  clientName: z.string().trim().min(1).max(100),
  redirectUris: z.array(z.string().trim().min(1).max(2048)).min(1).max(15),
  tokenEndpointAuthMethod: z
    .enum(['none', 'client_secret_post', 'client_secret_basic'])
    .default('client_secret_post'),
  allowedPermissions: z.array(z.enum(MCP_PERMISSION_IDS)).optional(),
  clientUri: z.string().trim().max(1024).optional(),
});

export async function GET(req: NextRequest) {
  try {
    const authResult = await requireUser(req);
    if ('errorResponse' in authResult) return authResult.errorResponse;

    const rl = await checkRateLimit({
      key: `mcp-oauth-clients-get:${authResult.user.uid}`,
      limit: 120,
      windowMs: 60 * 1000,
    });
    if (!rl.allowed) return rateLimitResponse(rl.retryAfterSeconds);

    const isAdmin = isAdminEmail(authResult.user.email);
    const clients = await listOAuthClientsForUser({
      uid: authResult.user.uid,
      isAdmin,
    });
    return NextResponse.json({ clients });
  } catch (err) {
    return safeErrorResponse(err, 'Failed to load OAuth clients');
  }
}

export async function POST(req: NextRequest) {
  try {
    const csrfError = verifyCsrfAndJson(req);
    if (csrfError) return csrfError;

    const authResult = await requireUser(req);
    if ('errorResponse' in authResult) return authResult.errorResponse;

    const rl = await checkRateLimit({
      key: `mcp-oauth-clients-create:${authResult.user.uid}`,
      limit: 20,
      windowMs: 15 * 60 * 1000,
    });
    if (!rl.allowed) return rateLimitResponse(rl.retryAfterSeconds);

    const body = await req.json().catch(() => null);
    const parsed = createClientSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Invalid OAuth client payload' },
        { status: 400 }
      );
    }

    for (const uri of parsed.data.redirectUris) {
      if (!validateOAuthRedirectUri(uri)) {
        return NextResponse.json(
          {
            error: `Invalid callback URL "${uri}". Use exact https:// URLs (or http://localhost) without wildcards.`,
          },
          { status: 400 }
        );
      }
    }

    const ownerIsAdmin = isAdminEmail(authResult.user.email);
    const created = await createManualOAuthClient({
      clientName: parsed.data.clientName,
      redirectUris: parsed.data.redirectUris,
      tokenEndpointAuthMethod: parsed.data.tokenEndpointAuthMethod,
      allowedPermissions: parsed.data.allowedPermissions,
      clientUri: parsed.data.clientUri,
      ownerUid: authResult.user.uid,
      ownerEmail: authResult.user.email,
      ownerIsAdmin,
    });

    logSecurityEvent('mcp_oauth_manual_client_created', {
      uid: authResult.user.uid,
      clientId: created.client.clientId,
      authMethod: created.client.tokenEndpointAuthMethod,
      ip: getClientIp(req),
    });

    return NextResponse.json(created, { status: 201 });
  } catch (err) {
    return safeErrorResponse(err, 'Failed to register OAuth client');
  }
}
