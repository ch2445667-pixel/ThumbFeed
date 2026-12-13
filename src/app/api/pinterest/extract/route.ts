import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { extractPinterestPins } from '../../../../lib/extractorsService';
import {
  requireAdmin,
  verifyCsrfAndJson,
  getClientIp,
  logSecurityEvent,
  safeErrorResponse,
} from '../../../../lib/serverAuth';
import { checkRateLimit, rateLimitResponse } from '../../../../lib/rateLimit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const extractSchema = z.object({
  url: z.string().trim().max(2048).optional(),
  urls: z.array(z.string().trim().max(2048)).max(50).optional(),
  text: z.string().max(50000).optional(),
});

export async function POST(req: NextRequest) {
  try {
    const csrfError = verifyCsrfAndJson(req);
    if (csrfError) return csrfError;

    const authResult = await requireAdmin(req);
    if ('errorResponse' in authResult) return authResult.errorResponse;

    const ip = getClientIp(req);
    const rl = await checkRateLimit({
      key: `pinterest-extract:${authResult.user.uid}`,
      limit: 20,
      windowMs: 15 * 60 * 1000,
    });
    if (!rl.allowed) {
      logSecurityEvent('rate_limit_exceeded', { endpoint: '/api/pinterest/extract', uid: authResult.user.uid, ip });
      return rateLimitResponse(rl.retryAfterSeconds);
    }

    const rawBody = await req.json().catch(() => null);
    const parsed = extractSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid Pinterest extract payload' }, { status: 400 });
    }

    const result = await extractPinterestPins(parsed.data);
    if (result.error) {
      return NextResponse.json({ error: result.error }, { status: 400 });
    }

    return NextResponse.json({
      success: true,
      count: result.items.length,
      items: result.items,
    });
  } catch (err: unknown) {
    return safeErrorResponse(err, 'Failed to extract Pinterest pins');
  }
}
