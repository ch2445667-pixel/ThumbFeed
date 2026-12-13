import { NextRequest, NextResponse } from 'next/server';
import { listOAuthGrantsForUser } from '@/lib/mcpOAuthStore';
import {
  isAdminEmail,
  requireUser,
  safeErrorResponse,
} from '@/lib/serverAuth';
import { checkRateLimit, rateLimitResponse } from '@/lib/rateLimit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    const authResult = await requireUser(req);
    if ('errorResponse' in authResult) return authResult.errorResponse;

    const rl = await checkRateLimit({
      key: `mcp-oauth-grants-get:${authResult.user.uid}`,
      limit: 120,
      windowMs: 60 * 1000,
    });
    if (!rl.allowed) return rateLimitResponse(rl.retryAfterSeconds);

    const grants = await listOAuthGrantsForUser({
      uid: authResult.user.uid,
      isAdmin: isAdminEmail(authResult.user.email),
    });
    return NextResponse.json({ grants });
  } catch (err) {
    return safeErrorResponse(err, 'Failed to load connected AI applications');
  }
}
