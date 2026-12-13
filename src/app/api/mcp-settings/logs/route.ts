import { NextRequest, NextResponse } from 'next/server';
import { clearMcpAuditLogs, queryMcpAuditLogs } from '@/lib/mcpStore';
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

export async function GET(req: NextRequest) {
  try {
    const authResult = await requireUser(req);
    if ('errorResponse' in authResult) return authResult.errorResponse;

    const rl = await checkRateLimit({
      key: `mcp-logs-get:${authResult.user.uid}`,
      limit: 120,
      windowMs: 60 * 1000,
    });
    if (!rl.allowed) return rateLimitResponse(rl.retryAfterSeconds);

    const url = new URL(req.url);
    const statusParam = url.searchParams.get('status') || 'all';
    const status =
      statusParam === 'success' || statusParam === 'error' || statusParam === 'denied'
        ? statusParam
        : 'all';

    const logs = await queryMcpAuditLogs({
      uid: authResult.user.uid,
      isAdmin: isAdminEmail(authResult.user.email),
      search: url.searchParams.get('search') || undefined,
      status,
      toolName: url.searchParams.get('toolName') || undefined,
      keyId: url.searchParams.get('keyId') || undefined,
      limit: Number(url.searchParams.get('limit') || 100),
    });

    return NextResponse.json({ logs });
  } catch (err) {
    return safeErrorResponse(err, 'Failed to fetch MCP audit logs');
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const csrfError = verifyCsrfAndJson(req, { requireJson: false });
    if (csrfError) return csrfError;

    const authResult = await requireUser(req);
    if ('errorResponse' in authResult) return authResult.errorResponse;

    const rl = await checkRateLimit({
      key: `mcp-logs-delete:${authResult.user.uid}`,
      limit: 20,
      windowMs: 15 * 60 * 1000,
    });
    if (!rl.allowed) return rateLimitResponse(rl.retryAfterSeconds);

    const removed = await clearMcpAuditLogs({
      uid: authResult.user.uid,
      isAdmin: isAdminEmail(authResult.user.email),
    });

    logSecurityEvent('mcp_logs_cleared', {
      uid: authResult.user.uid,
      removed,
      ip: getClientIp(req),
    });

    return NextResponse.json({ success: true, removed });
  } catch (err) {
    return safeErrorResponse(err, 'Failed to clear MCP audit logs');
  }
}
