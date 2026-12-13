import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { revokeOAuthGrant, updateOAuthGrantPermissions } from '@/lib/mcpOAuthStore';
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

const patchGrantSchema = z.object({
  permissions: z.array(z.enum(MCP_PERMISSION_IDS)).min(1),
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
      key: `mcp-oauth-grants-patch:${authResult.user.uid}`,
      limit: 40,
      windowMs: 5 * 60 * 1000,
    });
    if (!rl.allowed) return rateLimitResponse(rl.retryAfterSeconds);

    const { id } = await context.params;
    const body = await req.json().catch(() => null);
    const parsed = patchGrantSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Select at least one valid permission' },
        { status: 400 }
      );
    }

    const updated = await updateOAuthGrantPermissions({
      grantId: id,
      actorUid: authResult.user.uid,
      actorIsAdmin: isAdminEmail(authResult.user.email),
      permissions: parsed.data.permissions,
    });
    if (!updated) {
      return NextResponse.json({ error: 'Connected application grant not found' }, { status: 404 });
    }

    logSecurityEvent('mcp_oauth_grant_permissions_updated', {
      uid: authResult.user.uid,
      grantId: updated.id,
      permissionCount: updated.permissions.length,
      ip: getClientIp(req),
    });

    return NextResponse.json({ grant: updated });
  } catch (err) {
    return safeErrorResponse(err, 'Failed to update application permissions');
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
      key: `mcp-oauth-grants-del:${authResult.user.uid}`,
      limit: 40,
      windowMs: 5 * 60 * 1000,
    });
    if (!rl.allowed) return rateLimitResponse(rl.retryAfterSeconds);

    const { id } = await context.params;
    const revoked = await revokeOAuthGrant({
      grantId: id,
      actorUid: authResult.user.uid,
      actorIsAdmin: isAdminEmail(authResult.user.email),
    });
    if (!revoked) {
      return NextResponse.json({ error: 'Connected application grant not found' }, { status: 404 });
    }

    logSecurityEvent('mcp_oauth_grant_revoked', {
      uid: authResult.user.uid,
      grantId: id,
      ip: getClientIp(req),
    });

    return NextResponse.json({ revoked: true });
  } catch (err) {
    return safeErrorResponse(err, 'Failed to revoke application access');
  }
}
