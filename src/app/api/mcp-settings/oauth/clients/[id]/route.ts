import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import {
  deleteOAuthClient,
  updateOAuthClient,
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

const patchClientSchema = z.object({
  action: z.enum(['update', 'rotate_secret', 'enable', 'disable']).optional(),
  clientName: z.string().trim().min(1).max(100).optional(),
  redirectUris: z.array(z.string().trim().min(1).max(2048)).min(1).max(15).optional(),
  enabled: z.boolean().optional(),
  allowedPermissions: z.array(z.enum(MCP_PERMISSION_IDS)).nullable().optional(),
});

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const csrfError = verifyCsrfAndJson(req);
    if (csrfError) return csrfError;

    const authResult = await requireUser(req);
    if ('errorResponse' in authResult) return authResult.errorResponse;

    const rl = await checkRateLimit({
      key: `mcp-oauth-clients-patch:${authResult.user.uid}`,
      limit: 40,
      windowMs: 5 * 60 * 1000,
    });
    if (!rl.allowed) return rateLimitResponse(rl.retryAfterSeconds);

    const { id } = await context.params;
    const body = await req.json().catch(() => null);
    const parsed = patchClientSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Invalid OAuth client update payload' },
        { status: 400 }
      );
    }

    if (parsed.data.redirectUris) {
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
    }

    const updated = await updateOAuthClient({
      id,
      actorUid: authResult.user.uid,
      actorIsAdmin: isAdminEmail(authResult.user.email),
      ...parsed.data,
    });
    if (!updated) {
      return NextResponse.json({ error: 'OAuth client not found or access denied' }, { status: 404 });
    }

    logSecurityEvent('mcp_oauth_client_updated', {
      uid: authResult.user.uid,
      clientId: updated.client.clientId,
      action: parsed.data.action || 'update',
      ip: getClientIp(req),
    });

    return NextResponse.json(updated);
  } catch (err) {
    return safeErrorResponse(err, 'Failed to update OAuth client');
  }
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const csrfError = verifyCsrfAndJson(req, { requireJson: false });
    if (csrfError) return csrfError;

    const authResult = await requireUser(req);
    if ('errorResponse' in authResult) return authResult.errorResponse;

    const rl = await checkRateLimit({
      key: `mcp-oauth-clients-del:${authResult.user.uid}`,
      limit: 40,
      windowMs: 5 * 60 * 1000,
    });
    if (!rl.allowed) return rateLimitResponse(rl.retryAfterSeconds);

    const { id } = await context.params;
    const deleted = await deleteOAuthClient({
      id,
      actorUid: authResult.user.uid,
      actorIsAdmin: isAdminEmail(authResult.user.email),
    });
    if (!deleted) {
      return NextResponse.json({ error: 'OAuth client not found or access denied' }, { status: 404 });
    }

    logSecurityEvent('mcp_oauth_client_deleted', {
      uid: authResult.user.uid,
      id,
      ip: getClientIp(req),
    });

    return NextResponse.json({ deleted: true });
  } catch (err) {
    return safeErrorResponse(err, 'Failed to delete OAuth client');
  }
}
