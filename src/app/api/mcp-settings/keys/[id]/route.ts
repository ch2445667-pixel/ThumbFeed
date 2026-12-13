import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { deleteMcpApiKey, updateMcpApiKey } from '@/lib/mcpStore';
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

const patchKeySchema = z.object({
  action: z.enum(['revoke', 'activate', 'regenerate', 'update']),
  name: z.string().trim().min(1).max(80).optional(),
  preset: z.enum(['readonly', 'editor', 'custom']).optional(),
  permissions: z.array(z.enum(MCP_PERMISSION_IDS)).optional(),
  expiresAt: z.string().trim().max(64).nullable().optional(),
});

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const csrfError = verifyCsrfAndJson(req);
    if (csrfError) return csrfError;

    const authResult = await requireUser(req);
    if ('errorResponse' in authResult) return authResult.errorResponse;

    const ip = getClientIp(req);
    const rl = await checkRateLimit({
      key: `mcp-keys-patch:${authResult.user.uid}`,
      limit: 60,
      windowMs: 15 * 60 * 1000,
    });
    if (!rl.allowed) return rateLimitResponse(rl.retryAfterSeconds);

    const { id } = await params;
    const body = await req.json().catch(() => null);
    const parsed = patchKeySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid key update payload' }, { status: 400 });
    }

    const actorIsAdmin = isAdminEmail(authResult.user.email);
    const result = await updateMcpApiKey({
      keyId: id,
      actorUid: authResult.user.uid,
      actorIsAdmin,
      ...parsed.data,
    });

    if (!result) {
      return NextResponse.json({ error: 'API key not found or access denied' }, { status: 404 });
    }

    logSecurityEvent(`mcp_key_${parsed.data.action}`, {
      uid: authResult.user.uid,
      keyId: id,
      ip,
    });

    return NextResponse.json(result);
  } catch (err) {
    return safeErrorResponse(err, 'Failed to update API key');
  }
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const csrfError = verifyCsrfAndJson(req, { requireJson: false });
    if (csrfError) return csrfError;

    const authResult = await requireUser(req);
    if ('errorResponse' in authResult) return authResult.errorResponse;

    const ip = getClientIp(req);
    const rl = await checkRateLimit({
      key: `mcp-keys-delete:${authResult.user.uid}`,
      limit: 60,
      windowMs: 15 * 60 * 1000,
    });
    if (!rl.allowed) return rateLimitResponse(rl.retryAfterSeconds);

    const { id } = await params;
    const actorIsAdmin = isAdminEmail(authResult.user.email);
    const deleted = await deleteMcpApiKey({
      keyId: id,
      actorUid: authResult.user.uid,
      actorIsAdmin,
    });

    if (!deleted) {
      return NextResponse.json({ error: 'API key not found or access denied' }, { status: 404 });
    }

    logSecurityEvent('mcp_key_deleted', {
      uid: authResult.user.uid,
      keyId: id,
      ip,
    });

    return NextResponse.json({ success: true });
  } catch (err) {
    return safeErrorResponse(err, 'Failed to delete API key');
  }
}
