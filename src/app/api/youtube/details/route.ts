import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { fetchYouTubeVideoDetailsBatch } from '@/lib/extractorsService';
import {
  requireAdmin,
  verifyCsrfAndJson,
  getClientIp,
  logSecurityEvent,
  safeErrorResponse,
} from '@/lib/serverAuth';
import { checkRateLimit, rateLimitResponse } from '@/lib/rateLimit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const detailsSchema = z.object({
  videoIds: z.array(z.string().trim().regex(/^[a-zA-Z0-9_-]{11}$/)).max(30),
});

export async function POST(req: NextRequest) {
  try {
    const csrfError = verifyCsrfAndJson(req);
    if (csrfError) return csrfError;

    const authResult = await requireAdmin(req);
    if ('errorResponse' in authResult) return authResult.errorResponse;

    const ip = getClientIp(req);
    const rl = await checkRateLimit({
      key: `yt-details:${authResult.user.uid}`,
      limit: 60,
      windowMs: 15 * 60 * 1000,
    });
    if (!rl.allowed) {
      logSecurityEvent('rate_limit_exceeded', { endpoint: '/api/youtube/details', uid: authResult.user.uid, ip });
      return rateLimitResponse(rl.retryAfterSeconds);
    }

    const rawBody = await req.json().catch(() => null);
    const parsed = detailsSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid videoIds payload', details: {} }, { status: 400 });
    }

    const details = await fetchYouTubeVideoDetailsBatch(parsed.data.videoIds);
    return NextResponse.json({ details });
  } catch (error: unknown) {
    return safeErrorResponse(error, 'Failed to fetch YouTube details');
  }
}
